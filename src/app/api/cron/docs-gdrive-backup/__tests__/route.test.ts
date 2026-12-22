import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The nightly Drive backup's batch. It used to take the 15 oldest never-backed-up docs, then
 * changed docs only if room was left — so docs that always failed were picked every night and
 * starved everything else. Now never-backed-up docs are capped and rotate by day.
 */

const NEVER = Array.from({ length: 40 }, (_, i) => `n${String(i).padStart(2, "0")}`);
const db = vi.hoisted(() => ({ document: { count: vi.fn(), findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/auth/cron", () => ({ assertCron: vi.fn() }));
vi.mock("@/lib/logger", () => ({ loggerFor: () => ({ warn: vi.fn() }) }));
const backupDocument = vi.hoisted(() => vi.fn(async () => ({ action: "updated" })));
vi.mock("@/server/google-drive-backup", () => ({
  backupDocument,
  driveFor: vi.fn(() => ({})),
  ensureBackupFolder: vi.fn(async () => "folder"),
  resolveBackupAuth: vi.fn(async () => ({ client: {}, ownerEmail: "backup@example.com" })),
}));
vi.mock("@/server/workspaces/for-each", () => ({
  forEachWorkspace: async (_opts: unknown, fn: (ws: unknown) => Promise<unknown>) => [
    { ok: true, result: await fn({ id: "ws1", docsBackupEnabled: true, docsBackupFolderId: "folder" }) },
  ],
}));

import { GET } from "../route";

let staleIds: string[] = [];

function wire() {
  db.document.count.mockResolvedValue(NEVER.length);
  db.document.findMany.mockImplementation(async (args: { where: { gdriveBackedUpAt: unknown }; skip?: number; take: number }) => {
    if (args.where.gdriveBackedUpAt === null) {
      return NEVER.slice(args.skip ?? 0, (args.skip ?? 0) + args.take).map((id) => ({ id }));
    }
    return staleIds.map((id) => ({ id, updatedAt: new Date(2), gdriveBackedUpAt: new Date(1) }));
  });
}

const picked = () => (backupDocument.mock.calls as unknown as [unknown, unknown, string][]).map((c) => c[2]);
const run = () => GET({} as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  staleIds = [];
  wire();
});

describe("docs-gdrive-backup batch", () => {
  it("changed docs get a turn while a never-backed-up backlog is waiting", async () => {
    staleIds = ["s1", "s2", "s3"];
    await run();
    const ids = picked();
    // The 3 changed docs, then the spare room goes back to the backlog: 3 + 12 never-backed-up.
    expect(ids).toHaveLength(15);
    expect(new Set(ids).size).toBe(15);
    expect(ids).toEqual(expect.arrayContaining(["s1", "s2", "s3"]));
  });

  it("the never-backed-up window moves on from one day to the next", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T02:00:00Z"));
    await run();
    const first = picked();
    backupDocument.mockClear();
    vi.setSystemTime(new Date("2026-12-22T02:00:00Z"));
    await run();
    const second = picked();
    // Same docs every night was the bug: they must differ between days.
    expect(second).not.toEqual(first);
    expect(new Set([...first, ...second]).size).toBeGreaterThan(first.length);
  });

  it("never-backed-up docs are capped while many changed docs wait", async () => {
    staleIds = Array.from({ length: 20 }, (_, i) => `s${i}`);
    await run();
    const ids = picked();
    expect(ids).toHaveLength(15);
    expect(ids.filter((id) => id.startsWith("n"))).toHaveLength(10);
    expect(ids.filter((id) => id.startsWith("s"))).toHaveLength(5);
  });

  it("with nothing changed, the whole batch still goes to the backlog", async () => {
    await run();
    expect(picked()).toHaveLength(15);
    expect(new Set(picked()).size).toBe(15);
  });
});
