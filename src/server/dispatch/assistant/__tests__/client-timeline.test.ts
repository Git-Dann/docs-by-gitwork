import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Dispatch reads the client's week-by-week timeline (§357), the one Portal shows (§142). Document
 * lines pass the same visibility filter as every other Dispatch read (§279), and contacts' email
 * addresses never reach the model.
 */

const prisma = vi.hoisted(() => ({ document: { findMany: vi.fn<(args: unknown) => Promise<{ id: string }[]>>(async () => []) } }));
const loadDeliveryTimeline = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
vi.mock("@/server/client-delivery-timeline", () => ({ loadDeliveryTimeline }));

const { runTool, DISPATCH_TOOLS } = await import("../tools");

const scope = {
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions: [], workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Acme", slug: "acme" },
  surface: "web",
  canSeeMoney: false,
  isAdmin: false,
  documentTypes: ["PROPOSAL"],
} as unknown as Parameters<typeof runTool>[0];
const ctx = { conversationId: "c", imagesLeft: 3 };

const item = (id: string, kind: string, title: string, extra: Record<string, unknown> = {}) => ({
  id, kind, at: "2026-12-14T10:00:00Z", title, detail: null, href: null, people: [], group: null, ...extra,
});

beforeEach(() => {
  prisma.document.findMany.mockReset().mockResolvedValue([{ id: "d-ok" }]);
  loadDeliveryTimeline.mockReset().mockResolvedValue({
    clientName: "Acme",
    contacts: [{ name: "Ayesha", email: "ayesha@acme.test" }],
    from: "2026-11-23T00:00:00Z",
    readAt: "2026-12-15T00:00:00Z",
    failed: ["incidents"],
    weeks: [
      { start: "2026-12-14", label: "This week", counts: {}, items: [
        item("t1", "done", "Checkout flow", { people: ["Syed"], group: "v2.1" }),
        item("doc-sent:d-ok", "document", "Statement of work", { detail: "Sent", href: "/app/docs/d-ok" }),
        item("doc-sent:d-hidden", "document", "Private pricing note", { detail: "Sent", href: "/app/docs/d-hidden" }),
      ] },
      { start: "2026-12-07", label: "Last week", counts: {}, items: [] },
      { start: "2026-11-30", label: "w/c 30 Nov", counts: {}, items: [] },
    ],
    state: {
      waitingOnClient: [{ id: "w1", title: "App Store login", need: "Send the Apple ID", since: "2026-12-10T00:00:00Z", href: null }],
      nextRelease: { label: "v2.1", endDate: "2026-12-20T00:00:00Z", done: 3, total: 5 },
      inProgress: [{ id: "t2", title: "Push notifications", group: null, people: ["Harry"], dueDate: null }],
      upNext: [],
    },
  });
});

describe("client_timeline", () => {
  it("is offered to the model, after every older tool so the cached tool list doesn't move", () => {
    // Newer tools go after it (search_knowledge §364, client_facts §374); nothing older moves behind it.
    const names = DISPATCH_TOOLS.map((t) => t.name);
    expect(names.slice(names.indexOf("client_timeline"), names.indexOf("client_timeline") + 3)).toEqual(["client_timeline", "search_knowledge", "client_facts"]);
  });

  it("reads the Portal timeline for this client and says what couldn't be read", async () => {
    const out = await runTool(scope, "client_timeline", { weeks: 3 }, ctx);
    expect(loadDeliveryTimeline).toHaveBeenCalledWith("ws", "c1", { weeks: 3 });
    expect(out.text).toContain("Done: Checkout flow [v2.1] · Syed");
    expect(out.text).toContain("2 quiet weeks");
    expect(out.text).toContain("App Store login: Send the Apple ID");
    expect(out.text).toContain("Next release: v2.1, 3/5 done");
    expect(out.text).toContain("Couldn't read just now: incidents");
  });

  it("leaves out documents the asker can't open, and contacts' emails", async () => {
    const out = await runTool(scope, "client_timeline", {}, ctx);
    expect(out.text).toContain("Statement of work");
    expect(out.text).not.toContain("Private pricing note");
    expect(out.text).toContain("Client contacts: Ayesha");
    expect(out.text).not.toContain("ayesha@acme.test");
    const where = JSON.stringify(prisma.document.findMany.mock.calls[0][0]);
    expect(where).toContain("d-hidden");
    expect(where).toContain("PROPOSAL");
  });
});
