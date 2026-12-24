import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * client_facts (§374): the chat's own client's fact sheet only (the permission wall: another
 * client is a switch_client away), prices following canSeeMoney, registered with the Foundry
 * source, and refused in a whole-company chat.
 */

const listClientFacts = vi.hoisted(() => vi.fn());
const assertStillAllowed = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("../scope", () => ({ assertStillAllowed }));
vi.mock("@/server/client-facts/read", () => ({ listClientFacts }));

const { runTool, DISPATCH_TOOLS } = await import("../tools");
const { sourceOfTool } = await import("@/lib/dispatch/sources");
const { COMPANY_TOOLS, COMPANY_TOOL_REFUSAL } = await import("@/lib/dispatch/company");
const { DISPATCH_SYSTEM_PROMPT } = await import("@/lib/dispatch/prompt");

const base = {
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions: [], workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Acme", slug: "acme" },
  surface: "web",
  canSeeMoney: false,
  isAdmin: false,
  documentTypes: ["PROPOSAL"],
} as unknown as Parameters<typeof runTool>[0];
const ctx = { conversationId: "c", imagesLeft: 3 };

const fact = (id: string, kind: "fact" | "decision", text: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind,
  text,
  sourceType: "meeting",
  sourceId: `m-${id}`,
  sourceTitle: "Weekly check-in",
  sourceDate: "2026-12-10T10:00:00.000Z",
  price: false,
  supersededById: null,
  supersededAt: null,
  hiddenAt: null,
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  listClientFacts.mockResolvedValue({
    facts: [fact("a", "decision", "The launch moves to 14 March."), fact("b", "fact", "Priya owns the API.", { supersededById: "x" })],
    pricedHidden: 1,
  });
});

describe("client_facts", () => {
  it("comes after search_knowledge in the tool list, belongs to Foundry, takes no client and is in the guidance", () => {
    const t = DISPATCH_TOOLS.find((x) => x.name === "client_facts")!;
    expect(t.name).toBe("client_facts");
    expect(Object.keys((t.input_schema as { properties: object }).properties)).toEqual(["kind"]);
    expect(sourceOfTool("client_facts")).toBe("foundry");
    expect(COMPANY_TOOLS.has("client_facts")).toBe(false);
    expect(DISPATCH_SYSTEM_PROMPT).toMatch(/call client_facts first/);
  });

  it("reads this client's facts without prices for someone who can't see money, with each source", async () => {
    const out = await runTool(base, "client_facts", {}, ctx);
    expect(listClientFacts).toHaveBeenCalledWith("ws", "c1", { canSeePrices: false });
    expect(out.isError).toBeFalsy();
    expect(out.text).toContain("Decision · 2026-12-10: The launch moves to 14 March.");
    expect(out.text).toContain("[m-a]");
    expect(out.text).toContain("Earlier, replaced by a later line:");
    expect(out.text).toContain("1 line carrying prices left out");
    expect(out.sources?.[0]).toMatchObject({ kind: "meeting", id: "m-a", href: "/app/portal/acme?meeting=m-a" });
  });

  it("passes the money permission through", async () => {
    await runTool({ ...base, canSeeMoney: true }, "client_facts", {}, ctx);
    expect(listClientFacts).toHaveBeenCalledWith("ws", "c1", { canSeePrices: true });
  });

  it("checks the asker can still open the client before reading, and reads nothing if not", async () => {
    assertStillAllowed.mockRejectedValueOnce(new Error("You don't have access to this client any more."));
    const out = await runTool(base, "client_facts", {}, ctx);
    expect(assertStillAllowed).toHaveBeenCalledWith(base.user, "c1");
    expect(out.isError).toBe(true);
    expect(listClientFacts).not.toHaveBeenCalled();
  });

  it("is refused in a whole-company chat, where there is no one client", async () => {
    const company = { ...base, company: true, client: { id: "", name: "Gitwork", slug: "" } } as typeof base;
    const out = await runTool(company, "client_facts", {}, ctx);
    expect(out).toEqual({ text: COMPANY_TOOL_REFUSAL, isError: true });
    expect(listClientFacts).not.toHaveBeenCalled();
  });

  it("says so when the sheet is empty", async () => {
    listClientFacts.mockResolvedValue({ facts: [], pricedHidden: 0 });
    const out = await runTool(base, "client_facts", { kind: "decision" }, ctx);
    expect(out.text).toContain("No decisions on Acme's fact sheet yet");
  });
});
