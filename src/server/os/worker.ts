// The transcription worker's side of Foundry. The worker (deploy/os-worker/, whisper.cpp +
// pyannote) holds no database credentials and no AI key: it claims a queued upload over HTTP,
// downloads its segments, and posts back timed text and speaker turns. Foundry merges them,
// stores the transcript and runs the Claude analysis with the workspace's own key.
//
// Auth: `Authorization: Bearer $OS_WORKER_SECRET`. Unset secret → every worker call is refused.

import { timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readStoredUpload } from "@/server/blob-storage";
import { summaryRetryDue, SUMMARY_RETRY_MAX } from "@/lib/meeting-summary";
import { analyseOsMeeting } from "@/server/os/analysis";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";
import { nameVoices } from "@/lib/speakers";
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
  /**
   * Names this claim (its `claimedAt`, as ISO). The worker sends it back as the
   * `X-Foundry-OS-Claim` header on segment, transcript and fail calls, and a call naming an
   * older claim is refused (§430): a worker whose claim went stale and was retaken can no longer
   * land its late transcript or failure over the new one. Optional while deploy/os-worker does
   * not send it yet; without it the write is still a compare-and-set on the claim it read.
   */
  claimToken: string;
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
        // A suspended business's recordings wait (§368, §430): nothing is transcribed or sent to
        // its AI until it is lifted.
        workspace: ACTIVE_WORKSPACE,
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
      return { uploadId: next.id, claimToken: now.toISOString(), mode: next.mode, format: next.format, segments: next.manifest as unknown as Manifest };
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

/** The header the worker echoes its claim in (§430). */
export const OS_CLAIM_HEADER = "x-foundry-os-claim";

export function claimTokenOf(req: Request): string | null {
  return req.headers.get(OS_CLAIM_HEADER)?.trim() || null;
}

async function claimed(uploadId: string, claimToken: string | null = null) {
  const upload = await prisma.osUpload.findUnique({
    where: { id: uploadId },
    select: { id: true, status: true, claimedAt: true, meetingId: true, attempts: true, audioDeletedAt: true },
  });
  if (!upload || upload.status !== "PROCESSING") throw new OsIngestError("Not claimed.", 409);
  // A worker that names its claim may only act on that claim, not one retaken since (§430).
  if (claimToken && upload.claimedAt?.toISOString() !== claimToken) {
    throw new OsIngestError("This claim has been taken again.", 409);
  }
  return upload;
}

/** Ties a write to the claim `claimed()` read, so a retake in between makes it match nothing. */
function sameClaim(upload: { id: string; claimedAt: Date | null }) {
  return { id: upload.id, status: "PROCESSING" as const, claimedAt: upload.claimedAt };
}

export async function segmentBytes(uploadId: string, index: number, claimToken: string | null = null): Promise<Buffer> {
  await claimed(uploadId, claimToken);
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
  /** Voices the person has already named on the phone (§465). */
  names?: Record<string, string>;
};

export async function submitTranscript(uploadId: string, body: TranscriptSubmission, claimToken: string | null = null) {
  const upload = await claimed(uploadId, claimToken);
  const meetingId = upload.meetingId;
  if (!meetingId) throw new OsIngestError("Upload has no meeting.", 409);
  // If it was retaken since `claimed()`, nothing is written and the meeting is left to the new claim (§430).
  return storeTranscript(meetingId, body, sameClaim(upload), "This claim has been taken again.");
}

/**
 * The phone's own transcript (§443). It is taken while the upload waits for the worker, or once
 * the worker has given up on it. A claimed upload is left to the worker, and a finished one is
 * never overwritten: both are a 409, which tells the phone to stop offering it.
 */
export async function submitPhoneTranscript(actor: OsActor, uploadId: string, body: TranscriptSubmission) {
  const upload = await prisma.osUpload.findFirst({
    where: { id: uploadId, userId: actor.userId, workspaceId: actor.workspaceId },
    select: { id: true, status: true, meetingId: true },
  });
  if (!upload) throw new OsIngestError("Unknown upload.", 404);
  if (!upload.meetingId || (upload.status !== "QUEUED" && upload.status !== "FAILED")) {
    throw new OsIngestError("This recording isn't waiting for a transcript.", 409);
  }
  if (!body.segments.some((s) => s.text.trim())) {
    // The phone heard nothing, so stop saying it's waiting (§492). The upload stays queued: the phone's
    // model may only have failed to follow the language, and the worker's transcript still replaces this.
    await prisma.meeting.updateMany({
      where: { id: upload.meetingId, status: { in: ["AWAITING_TRANSCRIPT", "ERROR"] }, transcriptText: null },
      data: { status: "NO_TRANSCRIPT", summaryError: null },
    });
    return { lines: 0, analysis: { ok: false as const, reason: "Nothing was said." } };
  }
  return storeTranscript(upload.meetingId, body, { id: upload.id, status: upload.status }, "This recording has just been claimed.");
}

/** Writes the transcript only while the upload still matches `expect`, then runs the analysis. */
async function storeTranscript(meetingId: string, body: TranscriptSubmission, expect: Prisma.OsUploadWhereInput, taken: string) {
  const entries = nameVoices(mergeSpeakers(body.segments, body.turns), body.names ?? {});
  await prisma.$transaction(async (tx) => {
    // The upload first, as a compare-and-set.
    const done = await tx.osUpload.updateMany({ where: expect, data: { status: "COMPLETED", error: null } });
    if (done.count !== 1) throw new OsIngestError(taken, 409);
    await tx.meeting.update({
      where: { id: meetingId },
      data: {
        transcriptData: entries as unknown as object,
        transcriptText: entries.length ? flattenTranscript(entries) : null,
        status: entries.length ? "TRANSCRIBED" : "NO_TRANSCRIPT",
        summaryError: null, // a failed upload left its reason here
      },
    });
  });
  const analysis = entries.length ? await analyseOsMeeting(meetingId) : { ok: false as const, reason: "Nothing was said." };
  return { lines: entries.length, analysis };
}

export async function failUpload(uploadId: string, error: string, claimToken: string | null = null) {
  const upload = await claimed(uploadId, claimToken);
  const final = upload.attempts >= OS_MAX_ATTEMPTS;
  const set = await prisma.osUpload.updateMany({
    where: sameClaim(upload),
    data: { status: final ? "FAILED" : "QUEUED", claimedAt: null, error: error.slice(0, 300) },
  });
  if (set.count !== 1) throw new OsIngestError("This claim has been taken again.", 409);
  if (final) await failMeeting(upload.meetingId, error);
  return { final };
}

/** Longer than any summary takes: one still "being written" was cut off, by a deploy most likely. */
const CUT_OFF_MS = 20 * 60_000;
let retrying = false;

/**
 * Write the summaries that failed, backed off like Scribe's, and those cut off part way (§465).
 * Run every minute by the job worker, and by the transcription worker when idle: until then only
 * the second did, so with no worker running nothing was ever retried, whatever the page said.
 */
export async function retryOsAnalyses(now = new Date()) {
  if (retrying) return { due: 0, analysed: 0 }; // a summary can outlast the minute between runs
  retrying = true;
  try {
    return await retryDueAnalyses(now);
  } finally {
    retrying = false;
  }
}

async function retryDueAnalyses(now: Date) {
  // Counts as a failed try, so one that is cut off every time still ends.
  await prisma.meeting.updateMany({
    where: { source: "FOUNDRY_OS", status: "TRANSCRIBED", transcriptText: { not: null }, updatedAt: { lt: new Date(now.getTime() - CUT_OFF_MS) } },
    data: { status: "ERROR", summaryError: "Writing the summary was interrupted. It will be retried.", summaryAttempts: { increment: 1 }, summaryAttemptedAt: new Date(now.getTime() - CUT_OFF_MS) },
  });
  const failed = await prisma.meeting.findMany({
    where: {
      source: "FOUNDRY_OS",
      status: "ERROR",
      transcriptText: { not: null },
      summaryAttempts: { lt: SUMMARY_RETRY_MAX },
      workspace: ACTIVE_WORKSPACE, // never retry a suspended business's analyses (§430)
    },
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
