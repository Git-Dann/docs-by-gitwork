/**
 * The client moves a release's dates from their Board Timeline (src/server/wiki-board-release-dates.ts,
 * §178): scoped to the writer's client, counted against the per-wiki date quota, the team told,
 * and the body dates only.
 *
 * Prisma is an in-memory fake that honours the `where` it is given, so "another client's release
 * is a 404" is checked against the real query.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ releases: [] as Row[], hits: [] as Row[], locks: [] as string[] }));

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) {
      const cond = v as Row;
      if ("gte" in cond) return (row[k] as Date) >= (cond.gte as Date);
      return true;
    }
    return (row[k] ?? null) === v;
  });
}

vi.mock("@/lib/prisma", () => {
  const prisma: Record<string, unknown> = {
    clientRelease: {
      findFirst: vi.fn(async ({ where }: { where: Row }) => {
        const r = db.releases.find((x) => matches(x, where));
        return r ? { ...r } : null;
      }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const r = db.releases.find((x) => x.id === where.id)!;
        Object.assign(r, data);
        return { ...r };
      }),
    },
    rateLimitHit: {
      count: vi.fn(async ({ where }: { where: Row }) => db.hits.filter((h) => matches(h, where)).length),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        for (const d of data) db.hits.push({ createdAt: new Date(), ...d });
        return { count: data.length };
      }),
    },
    $executeRaw: vi.fn(async (_s: TemplateStringsArray, ...values: unknown[]) => {
      db.locks.push(String(values[0]));
      return 1;
    }),
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  return { prisma };
});
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/tasks", () => ({ moveTaskForClient: vi.fn(), assertClientInScope: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { updateReleaseDatesForBoard } from "../wiki-board-release-dates";
import type { BoardWriter } from "../wiki-board";
import { boardReleaseDatesSchema, releaseUpdateSchema } from "../validators";
import { dispatchNotification } from "@/server/notifications";

const clientA: BoardWriter = { wikiId: "wiki-a", clientId: "client-a", clientSlug: "a", name: "Luke M.", wikiUserId: "wu-1", userId: null };
const clientB: BoardWriter = { wikiId: "wiki-b", clientId: "client-b", clientSlug: "b", name: "Bea", wikiUserId: "wu-2", userId: null };

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

beforeEach(() => {
  db.hits.length = 0;
  db.locks.length = 0;
  db.releases.length = 0;
  db.releases.push({
    id: "rel-1",
    workspaceId: "ws",
    clientId: "client-a",
    version: "v2.0.4",
    name: "Q4: Refinement Session",
    changelogVersion: null,
    startDate: day("2026-11-02"),
    endDate: day("2026-11-16"),
    timelineHiddenAt: null,
    client: { slug: "big-wedge", releasesUseChangelog: false },
  });
  vi.mocked(dispatchNotification).mockClear();
});

describe("updateReleaseDatesForBoard", () => {
  it("moves the dates, under the board's lock, and pays into the date quota", async () => {
    const out = await updateReleaseDatesForBoard(clientA, "rel-1", { startDate: "2026-12-01", endDate: "2026-12-14" });
    expect(out).toEqual({ id: "rel-1", startDate: "2026-12-01", endDate: "2026-12-14", hidden: false });
    expect(db.releases[0].startDate).toEqual(day("2026-12-01"));
    expect(db.locks).toEqual(["board-write:wiki-a"]);
    expect(db.hits).toHaveLength(1);
  });

  it("tells the team, naming the release and what it was", async () => {
    await updateReleaseDatesForBoard(clientA, "rel-1", { endDate: "2026-12-14" });
    expect(dispatchNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { kind: "clientTeam" },
        title: "Luke M. moved the dates of v2.0.4 · Q4: Refinement Session",
        body: "Was 2 Nov – 16 Nov, now 2 Nov – 14 Dec.",
        actionUrl: "/app/portal/big-wedge/wiki#board",
      }),
    );
  });

  it("saving the same dates tells nobody", async () => {
    await updateReleaseDatesForBoard(clientA, "rel-1", { startDate: "2026-11-02", endDate: "2026-11-16" });
    expect(dispatchNotification).not.toHaveBeenCalled();
  });

  it("⚠️ another client's release is a 404, and nothing changes", async () => {
    await expect(updateReleaseDatesForBoard(clientB, "rel-1", { startDate: "2027-01-01" })).rejects.toMatchObject({ status: 404 });
    expect(db.releases[0].startDate).toEqual(day("2026-11-02"));
  });

  it("moving only the end can't put it before the start", async () => {
    await expect(updateReleaseDatesForBoard(clientA, "rel-1", { endDate: "2026-10-01" })).rejects.toMatchObject({ status: 400 });
  });

  it("clears a date with null", async () => {
    const out = await updateReleaseDatesForBoard(clientA, "rel-1", { endDate: null });
    expect(out.endDate).toBeNull();
  });
});

describe("hiding a release from the timeline (§179)", () => {
  it("hides it, keeps its dates, and tells the team", async () => {
    const out = await updateReleaseDatesForBoard(clientA, "rel-1", { hidden: true });
    expect(out).toMatchObject({ hidden: true, startDate: "2026-11-02", endDate: "2026-11-16" });
    expect(db.releases[0].timelineHiddenAt).toBeInstanceOf(Date);
    expect(db.hits).toHaveLength(1);
    expect(dispatchNotification).toHaveBeenCalledTimes(1);
    expect(dispatchNotification).toHaveBeenCalledWith(expect.objectContaining({ title: "Luke M. hid v2.0.4 · Q4: Refinement Session from the timeline" }));
  });

  it("hiding twice keeps when it was first hidden, and tells nobody the second time", async () => {
    await updateReleaseDatesForBoard(clientA, "rel-1", { hidden: true });
    const first = db.releases[0].timelineHiddenAt;
    vi.mocked(dispatchNotification).mockClear();
    await updateReleaseDatesForBoard(clientA, "rel-1", { hidden: true });
    expect(db.releases[0].timelineHiddenAt).toBe(first);
    expect(dispatchNotification).not.toHaveBeenCalled();
  });

  it("puts it back", async () => {
    await updateReleaseDatesForBoard(clientA, "rel-1", { hidden: true });
    const out = await updateReleaseDatesForBoard(clientA, "rel-1", { hidden: false });
    expect(out.hidden).toBe(false);
    expect(db.releases[0].timelineHiddenAt).toBeNull();
  });

  it("⚠️ another client can't hide it", async () => {
    await expect(updateReleaseDatesForBoard(clientB, "rel-1", { hidden: true })).rejects.toMatchObject({ status: 404 });
    expect(db.releases[0].timelineHiddenAt).toBeNull();
  });
});

describe("releaseUpdateSchema (the team's route)", () => {
  it("keeps the changelog version and the hidden switch, which it used to strip", () => {
    const parsed = releaseUpdateSchema.parse({ changelogVersion: "2.0.4", timelineHidden: true });
    expect(parsed).toEqual({ changelogVersion: "2.0.4", timelineHidden: true });
  });
});

describe("boardReleaseDatesSchema", () => {
  it("takes the dates and nothing else: the version and changelog number are the team's", () => {
    expect(boardReleaseDatesSchema.safeParse({ startDate: "2026-12-01", endDate: null }).success).toBe(true);
    expect(boardReleaseDatesSchema.safeParse({ hidden: true }).success).toBe(true);
    expect(boardReleaseDatesSchema.safeParse({ startDate: "2026-12-01", changelogVersion: "9.9" }).success).toBe(false);
    expect(boardReleaseDatesSchema.safeParse({ version: "v9" }).success).toBe(false);
  });

  it("refuses an empty body, a bad day, and an end before the start", () => {
    expect(boardReleaseDatesSchema.safeParse({}).success).toBe(false);
    expect(boardReleaseDatesSchema.safeParse({ startDate: "2026-02-31" }).success).toBe(false);
    expect(boardReleaseDatesSchema.safeParse({ startDate: "2026-12-10", endDate: "2026-12-01" }).success).toBe(false);
  });
});
