import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ completeText: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUniqueOrThrow: async () => ({ id: "w1" }) },
    socialPost: { findMany: async () => [] },
    socialPhoto: { findFirst: async () => null },
    workspaceClient: { findMany: async () => [] },
  },
}));
vi.mock("@/server/ai-provider", () => ({
  completeText: h.completeText,
  parseJsonObject: (s: string) => JSON.parse(s),
  resolveAiConfig: () => ({}),
}));
vi.mock("@/server/social", () => ({
  plannerOwner: async () => ({ id: "u1", name: "Pat" }),
  loadProfile: async () => ({
    home: false,
    profile: { role: "", voice: "", topics: ["Claims"], facts: "Acme Desk builds a claim from the job card.", link: "", brands: [], packs: [], days: [] },
  }),
}));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { changePost, writePost } from "../social-writer";

const user = { id: "u1", workspaceId: "w1", role: "ADMIN", permissions: [] } as unknown as EffectiveUser;
const input = { topic: "", brief: "", carousel: false, slot: 0, used: [] };
const reply = (line: string) =>
  JSON.stringify({ about: "Claims", strength: "Care", text: `${line}\n\nThe claim starts from the job card, so nobody types it twice.`, comment: "Say hello.", art: { kind: "say", brand: "house", tone: 0, head: "Who has it?", items: ["Nobody."] } });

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

  it("needs something to change, and the AI permission", async () => {
    await expect(changePost(user, { ...change, what: "words", ask: "" })).rejects.toMatchObject({ status: 400 });
    await expect(changePost({ ...user, role: "DEVELOPER" } as EffectiveUser, { ...change, what: "words" })).rejects.toThrow("Generate with AI");
    expect(h.completeText).not.toHaveBeenCalled();
  });
});
