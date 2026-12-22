// Foundry OS ingest: the phone's recordings arrive here as verified WAV segments.
//
// Contract: Git-Dann/foundry-os-android docs/api/foundry-os-ingest-v1.openapi.yaml. In short:
//   POST uploads                     create, or resume by idempotencyKey (201 new, 200 resumed)
//   PUT  uploads/{id}/segments/{i}   one segment; the body's SHA-256 must equal the header's
//                                    and the manifest's (201 stored, 200 already held, 422 bad)
//   POST uploads/{id}/complete       every segment held → the FOUNDRY_OS Meeting (202, jobId)
//   GET  jobs/{id}                   queued | processing | completed | failed
//
// Every lookup is by the caller's own userId AND workspaceId, and a miss is a 404 whoever owns
// the row, so an id never confirms that someone else's upload exists. The meeting is created
// with no client and owned by the recorder, so it is visible only to them (Portal lists a
// client's meetings, and this one has none).
//
// Nothing here transcribes. The upload waits as QUEUED until the transcription worker
// (docs/foundry-os.md, step 3) takes it; the job says so honestly rather than inventing a result.

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { placeUpload, deleteStoredUpload } from "@/server/blob-storage";
import type { OsActor } from "@/server/os/auth";
import { OS_MAX_SEGMENT_BYTES, type OsCreateUploadInput } from "@/server/validators";

export const AUDIO_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;
/** How long the phone should wait before asking again about a job nobody has picked up. */
const QUEUED_RETRY_MS = 5 * 60_000;
const PROCESSING_RETRY_MS = 30_000;

export class OsIngestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

type ManifestEntry = { index: number; bytes: number; sha256: string; durationMs?: number | null };

function manifestOf(json: Prisma.JsonValue): ManifestEntry[] {
  return Array.isArray(json) ? (json as unknown as ManifestEntry[]) : [];
}

function sameManifest(a: ManifestEntry[], b: ManifestEntry[]): boolean {
  if (a.length !== b.length) return false;
  const byIndex = new Map(a.map((s) => [s.index, s]));
  return b.every((s) => {
    const m = byIndex.get(s.index);
    return !!m && m.sha256 === s.sha256 && m.bytes === s.bytes;
  });
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type UploadSession = { uploadId: string; recordingId: string; receivedSegments: number[] };

async function receivedIndexes(uploadId: string): Promise<number[]> {
  const rows = await prisma.osUploadSegment.findMany({
    where: { uploadId },
    select: { index: true },
    orderBy: { index: "asc" },
  });
  return rows.map((r) => r.index);
}

async function ownUpload(actor: OsActor, uploadId: string) {
  const upload = await prisma.osUpload.findFirst({
    where: { id: uploadId, userId: actor.userId, workspaceId: actor.workspaceId },
  });
  if (!upload) throw new OsIngestError("Unknown upload.", 404);
  return upload;
}

// ── create / resume ────────────────────────────────────────────────────────

export async function createOrResumeUpload(
  actor: OsActor,
  input: OsCreateUploadInput,
): Promise<{ created: boolean; session: UploadSession }> {
  const manifest: ManifestEntry[] = input.segments
    .map((s) => ({ index: s.index, bytes: s.bytes, sha256: s.sha256, durationMs: s.durationMs ?? null }))
    .sort((a, b) => a.index - b.index);

  const existing = await prisma.osUpload.findUnique({
    where: { userId_idempotencyKey: { userId: actor.userId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) {
    // The same key in another workspace is a different recording as far as this caller can
    // see: refuse rather than leak or merge.
    if (existing.workspaceId !== actor.workspaceId) {
      throw new OsIngestError("This idempotencyKey is in use in another workspace.", 409);
    }
    if (!sameManifest(manifestOf(existing.manifest), manifest)) {
      throw new OsIngestError("This idempotencyKey was used with a different set of segments.", 409);
    }
    return {
      created: false,
      session: { uploadId: existing.id, recordingId: existing.id, receivedSegments: await receivedIndexes(existing.id) },
    };
  }

  try {
    const upload = await prisma.osUpload.create({
      data: {
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        idempotencyKey: input.idempotencyKey,
        clientRecordingId: input.clientRecordingId,
        title: input.title?.trim() || null,
        mode: input.mode ?? null,
        capturedAt: input.capturedAt ? new Date(input.capturedAt) : null,
        durationMs: input.durationMs ?? null,
        format: (input.format ?? undefined) as Prisma.InputJsonValue | undefined,
        manifest: manifest as unknown as Prisma.InputJsonValue,
      },
    });
    return { created: true, session: { uploadId: upload.id, recordingId: upload.id, receivedSegments: [] } };
  } catch (err) {
    // Two creates racing on the same key: the loser resumes the winner's session.
    if ((err as { code?: string }).code === "P2002") return createOrResumeUpload(actor, input);
    throw err;
  }
}

// ── segments ───────────────────────────────────────────────────────────────

export async function putSegment(
  actor: OsActor,
  uploadId: string,
  index: number,
  declaredSha256: string | null,
  body: Uint8Array,
): Promise<{ created: boolean }> {
  const upload = await ownUpload(actor, uploadId);
  if (upload.audioDeletedAt) throw new OsIngestError("This recording's audio has been deleted.", 404);

  const entry = manifestOf(upload.manifest).find((s) => s.index === index);
  if (!entry) throw new OsIngestError(`Segment ${index} is not in this upload's manifest.`, 422);
  if (!declaredSha256 || declaredSha256.toLowerCase() !== entry.sha256) {
    throw new OsIngestError("X-Content-SHA256 must match the manifest.", 422);
  }

  const held = await prisma.osUploadSegment.findUnique({
    where: { uploadId_index: { uploadId, index } },
    select: { sha256: true },
  });
  if (held) {
    if (held.sha256 === entry.sha256) return { created: false };
    throw new OsIngestError(`Segment ${index} is already held with a different hash.`, 422);
  }

  if (body.byteLength > OS_MAX_SEGMENT_BYTES) throw new OsIngestError("Segment too large.", 413);
  if (body.byteLength !== entry.bytes) {
    throw new OsIngestError(`Segment ${index} is ${body.byteLength} bytes; the manifest says ${entry.bytes}.`, 422);
  }
  const actual = sha256Hex(body);
  if (actual !== entry.sha256) throw new OsIngestError(`Segment ${index} failed its SHA-256 check.`, 422);

  const placed = await placeUpload(`os-audio/${actor.workspaceId}/${uploadId}`, {
    bytes: body,
    contentType: "audio/wav",
  });
  let raced = false;
  try {
    await prisma.osUploadSegment.create({
      data: {
        uploadId,
        index,
        bytes: body.byteLength,
        sha256: actual,
        storageKey: placed.storageKey,
        data: placed.bytes ? Buffer.from(placed.bytes) : null,
      },
    });
  } catch (err) {
    await deleteStoredUpload(placed.storageKey);
    if ((err as { code?: string }).code !== "P2002") throw err;
    raced = true;
  }
  if (raced) {
    // A retry that raced the first attempt. Only call it held after reading the winner's row.
    const winner = await prisma.osUploadSegment.findUnique({
      where: { uploadId_index: { uploadId, index } },
      select: { sha256: true },
    });
    if (winner?.sha256 !== entry.sha256) {
      throw new OsIngestError(`Segment ${index} could not be confirmed; send it again.`, 409);
    }
    return { created: false };
  }
  return { created: true };
}

// ── complete ───────────────────────────────────────────────────────────────

/** Thrown inside the complete transaction to roll back a meeting another complete beat (§430). */
class LostCompleteRace extends Error {}

export async function completeUpload(actor: OsActor, uploadId: string): Promise<{ jobId: string }> {
  const upload = await ownUpload(actor, uploadId);
  if (upload.meetingId) return { jobId: upload.id };

  const have = new Set(await receivedIndexes(upload.id));
  const missing = manifestOf(upload.manifest).map((s) => s.index).filter((i) => !have.has(i));
  if (missing.length) {
    const shown = missing.slice(0, 20).join(", ");
    throw new OsIngestError(`Missing segments: ${shown}${missing.length > 20 ? ", …" : ""}`, 409);
  }

  const now = new Date();
  const startedAt = upload.capturedAt ?? upload.createdAt;
  const title = upload.title || `Recording, ${startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;

  try {
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.osUpload.findUnique({ where: { id: upload.id }, select: { meetingId: true } });
      if (fresh?.meetingId) return;
      const meeting = await tx.meeting.create({
        data: {
          workspaceId: upload.workspaceId,
          source: "FOUNDRY_OS",
          title,
          startedAt,
          endedAt: upload.durationMs != null ? new Date(startedAt.getTime() + upload.durationMs) : null,
          durationMs: upload.durationMs,
          ownerUserId: upload.userId,
          status: "AWAITING_TRANSCRIPT",
        },
        select: { id: true },
      });
      // Compare-and-set on `meetingId: null` (§430). The re-read above is not enough: two
      // concurrent completes both read null under READ COMMITTED and each made a meeting. The
      // second updateMany waits on the first's row lock, then finds meetingId set and matches
      // nothing, so it throws and its meeting rolls back.
      const set = await tx.osUpload.updateMany({
        where: { id: upload.id, meetingId: null },
        data: {
          meetingId: meeting.id,
          status: "QUEUED",
          completedAt: now,
          audioDeleteAfter: new Date(now.getTime() + AUDIO_RETENTION_DAYS * DAY_MS),
        },
      });
      if (set.count !== 1) throw new LostCompleteRace();
    });
  } catch (err) {
    // The other complete won: the job exists, so this is the same idempotent answer.
    if (!(err instanceof LostCompleteRace)) throw err;
  }

  return { jobId: upload.id };
}

// ── job status ─────────────────────────────────────────────────────────────

export type JobStatus = {
  jobId: string;
  state: "queued" | "processing" | "completed" | "failed";
  retryAfterMs?: number;
  error: string | null;
  result: null | {
    meetingId: string | null;
    title: string;
    summary: string;
    processedBy: string;
    verifiedSegments: number;
    totalBytes: number;
    transcript: string | null;
    actionItems: string[];
    notes: string[];
  };
};

export async function getJob(actor: OsActor, jobId: string): Promise<JobStatus> {
  const upload = await prisma.osUpload.findFirst({
    where: { id: jobId, userId: actor.userId, workspaceId: actor.workspaceId, meetingId: { not: null } },
    include: {
      meeting: { select: { title: true, summary: true, transcriptText: true, decisions: true, actionItems: { select: { title: true, text: true } } } },
    },
  });
  if (!upload) throw new OsIngestError("Unknown job.", 404);

  switch (upload.status) {
    case "FAILED":
      return { jobId, state: "failed", error: upload.error ?? "Processing failed.", result: null };
    case "PROCESSING":
      return { jobId, state: "processing", retryAfterMs: PROCESSING_RETRY_MS, error: null, result: null };
    case "COMPLETED": {
      const m = upload.meeting;
      const manifest = manifestOf(upload.manifest);
      return {
        jobId,
        state: "completed",
        error: null,
        result: {
          meetingId: upload.meetingId,
          title: m?.title ?? upload.title ?? "Recording",
          summary: m?.summary ?? "",
          processedBy: "Foundry",
          verifiedSegments: manifest.length,
          totalBytes: manifest.reduce((n, s) => n + s.bytes, 0),
          transcript: m?.transcriptText ?? null,
          actionItems: (m?.actionItems ?? []).map((a) => a.title || a.text),
          notes: Array.isArray(m?.decisions) ? (m!.decisions as unknown[]).map(String) : [],
        },
      };
    }
    default:
      return { jobId, state: "queued", retryAfterMs: QUEUED_RETRY_MS, error: null, result: null };
  }
}
