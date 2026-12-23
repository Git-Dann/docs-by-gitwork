/** The public /timeline/[token] share carries releases, with nothing but titles and done-ness. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: { findFirst: async () => ({ id: "c1", name: "Wedge" }) },
    featureBlock: { findMany: async () => [] },
    milestone: { findMany: async () => [] },
    task: { findMany: async () => [] },
    clientRelease: {
      findMany: async () => [
        {
          id: "r2",
          version: "v2.0.0",
          name: "Q4: Refinement",
          startDate: new Date("2026-11-01"),
          endDate: new Date("2026-11-14"),
          orderKey: 2,
          tasks: [
            { id: "t1", title: "Round setup editing", status: "DONE", dueDate: null },
            { id: "t2", title: "GPS re-center", status: "DOING", dueDate: null },
          ],
        },
        { id: "r9", version: "v9", name: null, startDate: null, endDate: null, orderKey: 9, tasks: [] },
      ],
    },
  },
}));
vi.mock("@/server/tasks", () => ({ assertClientInScope: async () => undefined }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
// §430: the share asks the workspace gate first; this business is usable.
vi.mock("@/server/workspaces/gate", () => ({ workspaceRefusal: async () => null }));
// §439: each listed task's card, the client's copy.
const cards = vi.hoisted(() => ({ load: vi.fn(async (): Promise<{ cards: Record<string, unknown>; releases: unknown[] }> => ({ cards: {}, releases: [] })) }));
vi.mock("@/server/wiki-board", () => ({ loadTimelineCards: cards.load }));

import { getPublicTimeline } from "../client-timeline";

describe("public timeline releases", () => {
  it("lists dated releases with progress and client-safe task fields only", async () => {
    const t = await getPublicTimeline("tok");
    expect(t!.releases).toHaveLength(1);
    const r = t!.releases[0];
    expect(r).toMatchObject({ id: "r2", name: expect.stringContaining("v2.0.0"), progress: 50, estimated: false });
    expect(r.tasks).toEqual([
      { id: "t1", title: "Round setup editing", done: true },
      { id: "t2", title: "GPS re-center", done: false },
    ]);
  });

  it("carries the client's copy of each listed task's card (§439)", async () => {
    cards.load.mockReset().mockResolvedValue({ cards: { t1: { id: "t1", title: "Round setup editing" } }, releases: [{ id: "r2", label: "v2.0.0" }] });
    const t = await getPublicTimeline("tok");
    expect(cards.load).toHaveBeenCalledWith("c1", ["t1", "t2"]);
    expect(t!.cards).toEqual({ t1: { id: "t1", title: "Round setup editing" } });
    expect(t!.cardReleases).toEqual([{ id: "r2", label: "v2.0.0" }]);
  });

  it("still serves the timeline, without cards, when they fail to load", async () => {
    cards.load.mockReset().mockRejectedValue(new Error("db"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const t = await getPublicTimeline("tok");
    expect(t!.releases).toHaveLength(1);
    expect(t!.cards).toBeUndefined();
  });
});
