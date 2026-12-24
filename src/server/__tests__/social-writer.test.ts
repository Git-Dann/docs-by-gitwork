import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ completeText: vi.fn(), limit: vi.fn(), posts: vi.fn(), clients: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUniqueOrThrow: async () => ({ id: "w1", name: "Acme" }) },
    socialPost: { findMany: (a: unknown) => h.posts(a) },
    socialPhoto: { findFirst: async () => null },
    workspaceClient: { findMany: () => h.clients() },
  },
}));
vi.mock("@/server/ai-provider", () => ({
  completeText: h.completeText,
  parseJsonObject: (s: string) => JSON.parse(s),
  resolveAiConfig: () => ({}),
}));
vi.mock("@/server/rate-limit", () => ({ assertWithinRateLimit: (a: unknown) => h.limit(a) }));
vi.mock("@/server/social", () => ({
  plannerOwner: async () => ({ id: "u1", name: "Pat" }),
  loadProfile: async () => ({
    home: false,
    profile: { role: "", voice: "", topics: ["Claims"], facts: "Acme Desk builds a claim from the job card.", link: "", brands: [], packs: [], days: [] },
  }),
}));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { changePost, DAILY_LIMIT, writePost } from "../social-writer";

const user = { id: "u1", workspaceId: "w1", role: "ADMIN", permissions: [] } as unknown as EffectiveUser;
const input = { topic: "", brief: "", carousel: false, slot: 0, used: [] };
const reply = (line: string) =>
  JSON.stringify({ about: "Claims", strength: "Care", text: `${line}\n\nThe claim starts from the job card, so nobody types it twice.`, comment: "Say hello.", art: { kind: "say", brand: "house", tone: 0, head: "Who has it?", items: ["Nobody."] } });

beforeEach(() => {
  h.limit.mockReset();
  h.posts.mockReset().mockResolvedValue([]);
  h.clients.mockReset().mockResolvedValue([]);
});

describe("the writer doesn't name anyone the facts don't (§446)", () => {
  beforeEach(() => h.completeText.mockReset());

  it("writes once when there is nothing to fix", async () => {
    h.completeText.mockResolvedValue(reply("Who has the claim?"));
    expect((await writePost(user, input)).check).toBe("");
    expect(h.completeText).toHaveBeenCalledTimes(1);
  });

  it("rewrites once, naming the words to drop", async () => {
    h.completeText.mockResolvedValueOnce(reply("Who has that Zephyr claim?")).mockResolvedValueOnce(reply("Who has the claim?"));
    const post = await writePost(user, input);
    expect(h.completeText.mock.calls[1][0].user).toContain("not in the facts: Zephyr");
    expect(post.text).not.toContain("Zephyr");
    expect(post.check).toBe("");
  });

  it("flags the post when the name survives, or the rewrite fails", async () => {
    h.completeText.mockResolvedValue(reply("Who has that Zephyr claim?"));
    expect((await writePost(user, input)).check).toContain("Zephyr");
    h.completeText.mockReset().mockResolvedValueOnce(reply("Who has that Zephyr claim?")).mockRejectedValueOnce(new Error("down"));
    expect((await writePost(user, input)).check).toContain("Zephyr");
  });
});

describe("changing one post (§451)", () => {
  const art = { kind: "say" as const, brand: "acme", tone: 0, head: "Who has *it*?", items: ["Nobody."] };
  const change = { ask: "Shorter", text: "Who has the claim at Zephyr?", art };
  beforeEach(() => h.completeText.mockReset());

  it("gives back only the words when the words were asked for, and says what was asked", async () => {
    h.completeText.mockResolvedValue(JSON.stringify({ text: "Who has it?", art: { kind: "eighty", head: "Sneaky" } }));
    expect(await changePost(user, { ...change, what: "words" })).toEqual({ text: "Who has it?", check: "" });
    expect(h.completeText.mock.calls[0][0].user).toContain("<asked>\nShorter\n</asked>");
  });

  it("gives back only a picture when a picture was asked for: another kind, the same brand", async () => {
    h.completeText.mockResolvedValue(JSON.stringify({ text: "Sneaky", art: { kind: "eighty", brand: "other", tone: 1, head: "Nearly *there*", items: ["80%"] } }));
    const got = await changePost(user, { ...change, what: "picture", ask: "" });
    expect(got.text).toBeUndefined();
    expect(got.art).toMatchObject({ kind: "eighty", brand: "acme", head: "Nearly *there*" });
    expect(h.completeText.mock.calls[0][0].user).not.toMatch(/^say:/m);
  });

  it("lets a name already in the post stay, and flags a new one", async () => {
    h.completeText.mockResolvedValue(JSON.stringify({ text: "Who has it at Zephyr?" }));
    expect((await changePost(user, { ...change, what: "words" })).check).toBe("");
    h.completeText.mockReset().mockResolvedValue(JSON.stringify({ text: "Who has it at Quorvex?" }));
    expect((await changePost(user, { ...change, what: "words" })).check).toContain("Quorvex");
    expect(h.completeText).toHaveBeenCalledTimes(2);
  });

  it("needs something to change", async () => {
    await expect(changePost(user, { ...change, what: "words", ask: "" })).rejects.toMatchObject({ status: 400 });
    expect(h.completeText).not.toHaveBeenCalled();
  });
});

describe("everyone on the team can use the writer (§471)", () => {
  const dev = { ...user, role: "DEVELOPER" } as EffectiveUser;
  const change = { what: "words" as const, ask: "Shorter", text: "Who has it?", art: { kind: "say" as const, brand: "house", tone: 0, head: "Who?", items: [] } };

  it("counts each request against a daily limit of their own", async () => {
    h.completeText.mockReset().mockResolvedValue(reply("Who has the claim?"));
    await writePost(dev, input);
    await changePost(dev, change);
    expect(h.limit).toHaveBeenCalledTimes(2);
    expect(h.limit.mock.calls[0][0]).toMatchObject({ bucket: "social-ai:w1:u1", max: DAILY_LIMIT });
  });

  it("asks the AI nothing once the limit is reached", async () => {
    h.completeText.mockReset();
    h.limit.mockRejectedValue(Object.assign(new Error("That's all the AI writing for today."), { status: 429 }));
    await expect(writePost(dev, input)).rejects.toMatchObject({ status: 429 });
    await expect(changePost(dev, change)).rejects.toMatchObject({ status: 429 });
    expect(h.completeText).not.toHaveBeenCalled();
  });

  it("doesn't limit anyone who may use AI everywhere", async () => {
    h.completeText.mockReset().mockResolvedValue(reply("Who has the claim?"));
    await writePost(user, input);
    await writePost({ ...dev, permissions: ["ai.generate"] } as EffectiveUser, input);
    expect(h.limit).not.toHaveBeenCalled();
  });

  it("keeps clear of openings colleagues have already posted, never ones still being planned", async () => {
    h.completeText.mockReset().mockResolvedValue(reply("Who has the claim?"));
    h.posts.mockImplementation(async (a: { where: { userId: unknown } }) => (typeof a.where.userId === "string" ? [] : [{ text: "Nobody reads the bulletin.\n\nMore." }]));
    await writePost(user, input);
    expect(h.completeText.mock.calls[0][0].user).toContain("- Nobody reads the bulletin.");
    expect(h.posts.mock.calls[1][0].where).toEqual({ workspaceId: "w1", userId: { not: "u1" }, postedAt: { not: null } });
  });
});

describe("posts written together are different posts (§472)", () => {
  const line = (n: number, key: string) => (h.completeText.mock.calls[n][0].user as string).split("\n").find((l) => l.startsWith(key));

  it("gives each its own shape, way in and picture", async () => {
    h.completeText.mockReset().mockResolvedValue(reply("Who has the claim?"));
    for (let slot = 0; slot < 5; slot++) await writePost(user, { ...input, slot });
    for (const key of ["SHAPE:", "WAY IN:", "Use \""]) expect(new Set([0, 1, 2, 3, 4].map((n) => line(n, key))).size).toBe(5);
  });

  it("carries on from the drafts already there", async () => {
    h.completeText.mockReset().mockResolvedValue(reply("Who has the claim?"));
    await writePost(user, { ...input, slot: 1 });
    await writePost(user, { ...input, used: ["A first line", "Its headline"] });
    expect(line(1, "SHAPE:")).toBe(line(0, "SHAPE:"));
  });

  it("asks permission to name a client, never to name ourselves", async () => {
    h.clients.mockResolvedValue([{ name: "Acme" }, { name: "Beta Homes" }]);
    h.completeText.mockReset().mockResolvedValue(reply("Acme Desk has the claim."));
    expect((await writePost(user, input)).check).toBe("");
  });

  it("asks again when a figure or a story isn't in the facts, then says so", async () => {
    h.completeText.mockReset().mockResolvedValue(reply("I've seen 40 dealers lose it."));
    const { check } = await writePost(user, input);
    expect(h.completeText.mock.calls[1][0].user).toContain('Drop "40 dealers"');
    expect(check).toContain("Did that happen?");
  });
});
