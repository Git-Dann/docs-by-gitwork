/**
 * A wiki load with `board: false` builds the Board's summary from the skeleton and never runs the
 * full Board loader (§434); without it, the full Board is loaded and sent as before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  full: vi.fn(),
  skeleton: vi.fn(),
}));

vi.mock("@/lib/prisma", () => {
  // Every query answers "nothing": each section falls back to empty. Only the wiki row is real.
  // Every relation the include would bring (pages, changelog, …) reads as an empty list.
  const wikiRow = new Proxy({
    id: "w1",
    clientId: "c1",
    shareToken: null,
    shareEnabled: false,
    platforms: [],
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    client: { id: "c1", name: "Acme", slug: "acme", workspaceId: "ws" },
  } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : k === "then" ? undefined : []) });
  const model = new Proxy(
    {},
    {
      get: (_t, method: string) => async () => {
        if (method === "findUnique" || method === "findFirst" || method === "upsert" || method === "create") return wikiRow;
        if (method === "count") return 0;
        return [];
      },
    },
  );
  const prisma = new Proxy({}, { get: (_t, key: string) => (key.startsWith("$") ? async () => [] : model) });
  return { prisma };
});
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/wiki-board", async (orig) => {
  const real = await orig<typeof import("@/server/wiki-board")>();
  return { ...real, loadWikiBoard: spies.full, loadWikiBoardSkeleton: spies.skeleton };
});

import { getOrCreateWiki } from "@/server/wiki";
import { layoutBoard } from "@/lib/wiki-board-layout";

const board = { ...layoutBoard({ cards: [], columns: [], releases: [], completedAt: new Map() }), showAllTasks: true };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  spies.full.mockReset().mockResolvedValue(board);
  spies.skeleton.mockReset().mockResolvedValue(board);
});

describe("the wiki's light Board load (§434)", () => {
  it("board: false loads the skeleton, never the full Board, and sends only the summary", async () => {
    const dto = await getOrCreateWiki("c1", { board: false });
    expect(spies.skeleton).toHaveBeenCalledWith("c1");
    expect(spies.full).not.toHaveBeenCalled();
    expect(dto.board).toEqual({
      enabled: true,
      showAllTasks: true,
      lanes: [],
      releases: [],
      areas: [],
      keyDates: [],
      summary: { items: 0, cards: 0, waiting: 0, approved: 0, changes: 0 },
    });
  });

  it("without it, the full Board is loaded and sent", async () => {
    const dto = await getOrCreateWiki("c1");
    expect(spies.full).toHaveBeenCalledWith("c1");
    expect(spies.skeleton).not.toHaveBeenCalled();
    expect(dto.board.lanes.length).toBeGreaterThan(0);
  });
});
