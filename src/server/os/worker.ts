// The transcription worker's side of Foundry. The worker (deploy/os-worker/, whisper.cpp +
// pyannote) holds no database credentials and no AI key: it claims a queued upload over HTTP,
// downloads its segments, and posts back timed text and speaker turns. Foundry merges them,
// stores the transcript and runs the Claude analysis with the workspace's own key.
//
// Auth: `Authorization: Bearer $OS_WORKER_SECRET`. Unset secret → every worker call is refused.

import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { readStoredUpload } from "@/server/blob-storage";
import { summaryRetryDue, SUMMARY_RETRY_MAX } from "@/lib/meeting-summary";
import { analyseOsMeeting } from "@/server/os/analysis";
import { OsIngestError } from "@/server/os/ingest";
import { flattenTranscript, mergeSpeakers, type SpeakerTurn, type WhisperSegment } from "@/server/os/transcript";

export const OS_MAX_ATTEMPTS = 3;
/** A claim older than this is assumed dead (worker crashed) and may be taken again. */
const STALE_CLAIM_MS = 3 * 60 * 60_000;

export function isWorker(req: Request, secret = process.env.OS_WORKER_SECRET): boolean {
  if (!secret || secret.length < 32) return false;
  const header = req.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return false;
  const given = Buffer.from(header.slice(7).trim());
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}

type Manifest = { index: number; bytes: number; sha256: string }[];

export type Claim = {
  uploadId: string;
  mode: string | null;
  format: unknown;
  segments: Manifest;
} | null;

/** Take the oldest queued upload (or a dead claim). Null when there is nothing to do. */
export async function claimNext(now = new Date()): Promise<Claim> {
  const stale = new Date(now.getTime() - STALE_CLAIM_MS);
  await failSpentClaims(stale);
  for (let tries = 0; tries < 3; tries++) {
    const next = await prisma.osUpload.findFirst({
      where: {
        audioDeletedAt: null,
        // A dead claim is retaken only while it has attempts left (§430). Before, an upload
        // that crashed the worker every time was retaken every three hours, for ever.
        OR: [{ status: "QUEUED" }, { status: "PROCESSING", claimedAt: { lt: stale }, attempts: { lt: OS_MAX_ATTEMPTS } }],
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, status: true, claimedAt: true, mode: true, format: true, manifest: true },
    });
    if (!next) return null;
    // Compare-and-set on the state we read, so two workers never take the same upload.
    const taken = await prisma.osUpload.updateMany({
      where: { id: next.id, status: next.status, claimedAt: next.claimedAt },
      data: { status: "PROCESSING", claimedAt: now, attempts: { increment: 1 } },
    });
    if (taken.count === 1) {
      return { uploadId: next.id, mode: next.mode, format: next.format, segments: next.manifest as unknown as Manifest };
    }
  }
  return null;
}

/**
 * Dead claims that have used every attempt fail for good, the same way `failUpload` fails one on
 * its last attempt (§430). Compare-and-set on the claim we read, so a worker that finishes it
 * late still wins.
 */
async function failSpentClaims(stale: Date) {
  const spent = await prisma.osUpload.findMany({
    where: { status: "PROCESSING", claimedAt: { lt: stale }, attempts: { gte: OS_MAX_ATTEMPTS } },
    select: { id: true, claimedAt: true, meetingId: true },
    take: 20,
  });
  const error = "Transcription stopped responding too many times.";
  for (const u of spent) {
    const done = await prisma.osUpload.updateMany({
      where: { id: u.id, status: "PROCESSING", claimedAt: u.claimedAt },
      data: { status: "FAILED", claimedAt: null, error },
    });
    if (done.count === 1) await failMeeting(u.meetingId, error);
  }
}

/**
 * The upload has failed for good, so its meeting will never get a transcript. It used to stay
 * AWAITING_TRANSCRIPT with no reason, for ever (§430). ERROR with no transcript is never retried:
 * both summary retries need `transcriptText`.
 */
async function failMeeting(meetingId: string | null, error: string) {
  if (!meetingId) return;
  await prisma.meeting.updateMany({
    where: { id: meetingId, status: "AWAITING_TRANSCRIPT" },
    data: { status: "ERROR", summaryError: `Transcription failed: ${error}`.slice(0, 300) },
  });
}

async function claimed(uploadId: string) {
  const upload = await prisma.osUpload.findUnique({
    where: { id: uploadId },
    select: { id: true, status: true, meetingId: true, attempts: true, audioDeletedAt: true },
  });
  if (!upload || upload.status !== "PROCESSING") throw new OsIngestError("Not claimed.", 409);
  return upload;
}

export async function segmentBytes(uploadId: string, index: number): Promise<Buffer> {
  await claimed(uploadId);
  const seg = await prisma.osUploadSegment.findUnique({
    where: { uploadId_index: { uploadId, index } },
    select: { storageKey: true, data: true },
  });
  const bytes = seg ? await readStoredUpload({ storageKey: seg.storageKey, bytes: seg.data }) : null;
  if (!bytes) throw new OsIngestError("Segment not found.", 404);
  return bytes;
}

export type TranscriptSubmission = {
  language?: string | null;
  segments: WhisperSegment[];
  turns: SpeakerTurn[];
};

export async function submitTranscript(uploadId: string, body: TranscriptSubmission) {
  const upload = await claimed(uploadId);
  if (!upload.meetingId) throw new OsIngestError("Upload has no meeting.", 409);
  const entries = mergeSpeakers(body.segments, body.turns);
  await prisma.$transaction([
    prisma.meeting.update({
      where: { id: upload.meetingId },
      data: {
        transcriptData: entries as unknown as object,
        transcriptText: entries.length ? flattenTranscript(entries) : null,
        status: entries.length ? "TRANSCRIBED" : "NO_TRANSCRIPT",
      },
    }),
    prisma.osUpload.update({ where: { id: uploadId }, data: { status: "COMPLETED", error: null } }),
  ]);
  const analysis = entries.length ? await analyseOsMeeting(upload.meetingId) : { ok: false as const, reason: "Nothing was said." };
  return { lines: entries.length, analysis };
}

export async function failUpload(uploadId: string, error: string) {
  const upload = await claimed(uploadId);
  const final = upload.attempts >= OS_MAX_ATTEMPTS;
  await prisma.osUpload.update({
    where: { id: uploadId },
    data: { status: final ? "FAILED" : "QUEUED", claimedAt: null, error: error.slice(0, 300) },
  });
  if (final) await failMeeting(upload.meetingId, error);
  return { final };
}

/** Called by the worker when idle: retry analyses that failed, backed off like Scribe's. */
export async function retryOsAnalyses(now = new Date()) {
  const failed = await prisma.meeting.findMany({
    where: { source: "FOUNDRY_OS", status: "ERROR", transcriptText: { not: null }, summaryAttempts: { lt: SUMMARY_RETRY_MAX } },
    select: { id: true, summaryAttempts: true, summaryAttemptedAt: true },
    take: 20,
  });
  const due = failed
    .filter((m) => summaryRetryDue({ status: "ERROR", hasNotes: true, attempts: m.summaryAttempts, attemptedAt: m.summaryAttemptedAt, now }))
    .slice(0, 3);
  let ok = 0;
  for (const m of due) if ((await analyseOsMeeting(m.id)).ok) ok++;
  return { due: due.length, analysed: ok };
}
