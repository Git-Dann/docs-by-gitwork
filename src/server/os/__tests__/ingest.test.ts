/**
 * Foundry OS ingest (docs/foundry-os.md): the phone's recordings arrive as verified segments and
 * become a meeting only the recorder can see. These pin the contract the phone relies on
 * (Git-Dann/foundry-os-android docs/api/foundry-os-ingest-v1.openapi.yaml) and the ownership
 * rule: another person's upload id is a 404, never a confirmation it exists.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Upload = Record<string, unknown> & { id: string; userId: string; workspaceId: string; idempotencyKey: string };
type Segment = { id: string; uploadId: string; index: number; bytes: number; sha256: string; storageKey: string | null; data: Buffer | null };

const db = vi.hoisted(() => ({
  uploads: [] as Upload[],
  segments: [] as Segment[],
  meetings: [] as Record<string, unknown>[],
  seq: 0,
}));

function pick<T extends Record<string, unknown>>(row: T, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && "not" in (v as object)) return row[k] !== (v as { not: unknown }).not;
    if (v && typeof v === "object" && "lte" in (v as object)) return row[k] != null && (row[k] as Date) <= (v as { lte: Date }).lte;
    return row[k] === v;
  });
}

vi.mock("@/lib/prisma", () => {
  const osUpload = {
    findUnique: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.userId_idempotencyKey) {
        const k = where.userId_idempotencyKey as { userId: string; idempotencyKey: string };
        return db.uploads.find((u) => u.userId === k.userId && u.idempotencyKey === k.idempotencyKey) ?? null;
      }
      return db.uploads.find((u) => u.id === where.id) ?? null;
    }),
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const u = db.uploads.find((r) => pick(r, where));
      if (!u) return null;
      const meeting = db.meetings.find((m) => m.id === u.meetingId) ?? null;
      return { ...u, meeting: meeting ? { ...meeting, actionItems: [] } : null };
    }),
    findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
      db.uploads.filter((u) => pick(u, where)).map((u) => ({ id: u.id, segments: db.segments.filter((s) => s.uploadId === u.id) })),
    ),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `up${++db.seq}`, status: "RECEIVING", meetingId: null, audioDeletedAt: null, createdAt: new Date(), ...data } as unknown as Upload;
      db.uploads.push(row);
      return row;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const u = db.uploads.find((r) => r.id === where.id)!;
      Object.assign(u, data);
      return u;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = db.uploads.filter((u) => pick(u, where));
      for (const u of hit) Object.assign(u, data);
      return { count: hit.length };
    }),
  };
  const osUploadSegment = {
    findMany: vi.fn(async ({ where }: { where: { uploadId: string } }) =>
      db.segments.filter((s) => s.uploadId === where.uploadId).sort((a, b) => a.index - b.index),
    ),
    findUnique: vi.fn(async ({ where }: { where: { uploadId_index: { uploadId: string; index: number } } }) =>
      db.segments.find((s) => s.uploadId === where.uploadId_index.uploadId && s.index === where.uploadId_index.index) ?? null,
    ),
    create: vi.fn(async ({ data }: { data: Omit<Segment, "id"> }) => {
      const row = { id: `seg${++db.seq}`, ...data };
      db.segments.push(row);
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { uploadId: string }; data: Partial<Segment> }) => {
      for (const s of db.segments.filter((r) => r.uploadId === where.uploadId)) Object.assign(s, data);
      return { count: 1 };
    }),
  };
  const meeting = {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `m${++db.seq}`, ...data };
      db.meetings.push(row);
      return row;
    }),
  };
  const client = { osUpload, osUploadSegment, meeting } as Record<string, unknown>;
  // An interactive transaction rolls back the meetings it created when it throws, as Postgres would.
  client.$transaction = vi.fn(async (arg: unknown) => {
    if (typeof arg !== "function") return Promise.all(arg as Promise<unknown>[]);
    const before = db.meetings.length;
    try {
      return await (arg as (tx: unknown) => Promise<unknown>)(client);
    } catch (err) {
      // Drop the meetings made since it began that no upload points at (the loser's own).
      const kept = new Set(db.uploads.map((u) => u.meetingId));
      db.meetings = [...db.meetings.slice(0, before), ...db.meetings.slice(before).filter((m) => kept.has(m.id))];
      throw err;
    }
  });
  return { prisma: client };
});

vi.mock("@/server/blob-storage", () => ({
  placeUpload: vi.fn(async (_ns: string, u: { bytes: Uint8Array }) => ({ storageKey: null, bytes: u.bytes, thumb: null })),
  deleteStoredUpload: vi.fn(async () => undefined),
}));

import { completeUpload, createOrResumeUpload, getJob, putSegment, OsIngestError } from "@/server/os/ingest";
import { purgeExpiredOsAudio } from "@/server/os/audio-retention";
import { osCreateUploadSchema } from "@/server/validators";
import type { OsActor } from "@/server/os/auth";

const dan = { userId: "u-dan", workspaceId: "ws-1", user: {} } as unknown as OsActor;
const other = { userId: "u-other", workspaceId: "ws-1", user: {} } as unknown as OsActor;

const seg0 = Buffer.from("RIFF-segment-zero");
const seg1 = Buffer.from("RIFF-segment-one!");
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function request(overrides: Record<string, unknown> = {}) {
  return osCreateUploadSchema.parse({
    idempotencyKey: "recording:1",
    clientRecordingId: "6f1c1a52-6a43-4c2e-9d3f-2a7c8f0b1e11",
    title: "Kick-off",
    mode: "MEETING",
    capturedAt: Date.UTC(2026, 11, 7, 10, 0),
    durationMs: 120_000,
    segments: [
      { index: 0, bytes: seg0.length, sha256: hash(seg0) },
      { index: 1, bytes: seg1.length, sha256: hash(seg1) },
    ],
    ...overrides,
  });
}

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    if (e instanceof OsIngestError) return e.status;
    throw e;
  }
}

beforeEach(() => {
  db.uploads.length = 0;
  db.segments.length = 0;
  db.meetings.length = 0;
});

describe("creating and resuming an upload", () => {
  it("creates once, then resumes with the segments already held", async () => {
    const first = await createOrResumeUpload(dan, request());
    expect(first.created).toBe(true);
    await putSegment(dan, first.session.uploadId, 0, hash(seg0), seg0);

    const again = await createOrResumeUpload(dan, request());
    expect(again.created).toBe(false);
    expect(again.session.uploadId).toBe(first.session.uploadId);
    expect(again.session.receivedSegments).toEqual([0]);
  });

  it("refuses the same key with a different set of segments", async () => {
    await createOrResumeUpload(dan, request());
    const changed = request({ segments: [{ index: 0, bytes: seg0.length, sha256: hash(seg1) }] });
    expect(await status(createOrResumeUpload(dan, changed))).toBe(409);
  });

  it("rejects a manifest that repeats an index", () => {
    const bad = { ...request(), segments: [{ index: 0, bytes: 1, sha256: "a".repeat(64) }, { index: 0, bytes: 1, sha256: "b".repeat(64) }] };
    expect(osCreateUploadSchema.safeParse(bad).success).toBe(false);
  });
});

describe("segments", () => {
  it("stores a verified segment once; a retry is a 200, not a second copy", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    expect(await putSegment(dan, session.uploadId, 0, hash(seg0), seg0)).toEqual({ created: true });
    expect(await putSegment(dan, session.uploadId, 0, hash(seg0), seg0)).toEqual({ created: false });
    expect(db.segments).toHaveLength(1);
  });

  it("422s a body that does not match the manifest, or a header that does not", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    expect(await status(putSegment(dan, session.uploadId, 0, hash(seg0), seg1))).toBe(422);
    expect(await status(putSegment(dan, session.uploadId, 0, hash(seg1), seg0))).toBe(422);
    expect(await status(putSegment(dan, session.uploadId, 0, null, seg0))).toBe(422);
    expect(await status(putSegment(dan, session.uploadId, 7, hash(seg0), seg0))).toBe(422);
    expect(db.segments).toHaveLength(0);
  });

  it("someone else's upload is a 404", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    expect(await status(putSegment(other, session.uploadId, 0, hash(seg0), seg0))).toBe(404);
    expect(await status(completeUpload(other, session.uploadId))).toBe(404);
  });
});

describe("completing", () => {
  it("409s until every segment is held", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    await putSegment(dan, session.uploadId, 0, hash(seg0), seg0);
    expect(await status(completeUpload(dan, session.uploadId))).toBe(409);
    expect(db.meetings).toHaveLength(0);
  });

  it("makes one private FOUNDRY_OS meeting, keeps audio 30 days, and is idempotent", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    await putSegment(dan, session.uploadId, 0, hash(seg0), seg0);
    await putSegment(dan, session.uploadId, 1, hash(seg1), seg1);

    const { jobId } = await completeUpload(dan, session.uploadId);
    expect((await completeUpload(dan, session.uploadId)).jobId).toBe(jobId);

    expect(db.meetings).toHaveLength(1);
    const m = db.meetings[0];
    expect(m).toMatchObject({ source: "FOUNDRY_OS", ownerUserId: "u-dan", title: "Kick-off", durationMs: 120_000, status: "AWAITING_TRANSCRIPT" });
    expect(m.clientId).toBeUndefined();

    const up = db.uploads[0];
    expect(up.status).toBe("QUEUED");
    const days = ((up.audioDeleteAfter as Date).getTime() - (up.completedAt as Date).getTime()) / 86_400_000;
    expect(days).toBe(30);

    const job = await getJob(dan, jobId);
    expect(job).toMatchObject({ state: "queued", result: null });
    expect(await status(getJob(other, jobId))).toBe(404);
  });
});

describe("two completes at once (§430)", () => {
  it("make one meeting, and both get the same job", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    await putSegment(dan, session.uploadId, 0, hash(seg0), seg0);
    await putSegment(dan, session.uploadId, 1, hash(seg1), seg1);

    // Both read meetingId null before either writes it (the mock interleaves at each await).
    const [a, b] = await Promise.all([completeUpload(dan, session.uploadId), completeUpload(dan, session.uploadId)]);
    expect(a.jobId).toBe(b.jobId);
    expect(db.meetings).toHaveLength(1);
    expect(db.uploads[0].meetingId).toBe(db.meetings[0].id);
  });
});

describe("audio retention", () => {
  it("deletes the audio of uploads past their date and keeps the record", async () => {
    const { session } = await createOrResumeUpload(dan, request());
    await putSegment(dan, session.uploadId, 0, hash(seg0), seg0);
    await putSegment(dan, session.uploadId, 1, hash(seg1), seg1);
    await completeUpload(dan, session.uploadId);

    expect(await purgeExpiredOsAudio({ now: new Date() })).toEqual({ uploads: 0, segments: 0 });

    const later = new Date(Date.now() + 31 * 86_400_000);
    expect(await purgeExpiredOsAudio({ now: later })).toEqual({ uploads: 1, segments: 2 });
    expect(db.segments.every((s) => s.data === null && s.storageKey === null)).toBe(true);
    expect(db.segments).toHaveLength(2);
    expect(db.meetings).toHaveLength(1);
    expect(db.uploads[0].audioDeletedAt).toEqual(later);
  });
});
