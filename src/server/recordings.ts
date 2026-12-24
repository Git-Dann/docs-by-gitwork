/**
 * The Recordings page (§449): your own Foundry OS recordings, on the web. The same functions the
 * phone reads through (src/server/os/), so both show the same thing and every lookup is
 * by the caller's own user and workspace. Nobody opens anyone else's, Super Admins included. The one
 * exception is a recording's sound once it is filed under a client: see `canPlay` (§485).
 */

import { prisma } from "@/lib/prisma";
import { canGenerateAi, ForbiddenError, type EffectiveUser } from "@/server/auth/effective-user";
import { analyseOsMeeting } from "@/server/os/analysis";
import { assertClientAccess } from "@/server/client-assignments";
import type { OsActor } from "@/server/os/auth";
import { deleteOsRecording, fileOsMeeting, filingClients, renameOsMeeting } from "@/server/os/filing";
import { completeUpload, OsIngestError } from "@/server/os/ingest";
import { getOsMeeting, listOsMeetings, setOsActionItemDone, setOsBookmarks } from "@/server/os/meetings";
import { nameOsSpeakers } from "@/server/os/speakers";
import { isExternalRole } from "@/types/auth";

/** The caller as the recorder. Refuses a guest, and "view as": someone's recordings are private. */
export function asRecorder(user: EffectiveUser): OsActor {
  if (isExternalRole(user.role)) throw new ForbiddenError("Recordings are for your own team.");
  if (user.previewedBy) throw new ForbiddenError("Someone's recordings are private, so they aren't shown while viewing as them.");
  return { user, userId: user.id, workspaceId: user.workspaceId };
}

export async function loadRecordings(user: EffectiveUser) {
  const actor = asRecorder(user);
  const [recordings, clients] = await Promise.all([listOsMeetings(actor, 200), filingClients(user)]);
  return { recordings, clients };
}

export async function loadRecording(user: EffectiveUser, id: string) {
  return getOsMeeting(asRecorder(user), id);
}

/** The upload becomes a recording (§491). Answers with the id every /api/recordings route takes. */
export async function finishUpload(actor: OsActor, uploadId: string): Promise<{ uploadId: string; recordingId: string }> {
  await completeUpload(actor, uploadId);
  const done = await prisma.osUpload.findFirst({ where: { id: uploadId, userId: actor.userId, workspaceId: actor.workspaceId }, select: { meetingId: true } });
  if (!done?.meetingId) throw new OsIngestError("This recording was deleted.", 404);
  return { uploadId, recordingId: done.meetingId };
}

type Played = { id: string; workspaceId: string; ownerUserId: string | null; clientId: string | null };

/**
 * Who may hear a recording (§485): whoever made it, and, once it is filed under a client, anyone on
 * the team who can open that client. Never a guest, and never while viewing as someone.
 */
export async function canPlay(user: EffectiveUser | null, meeting: Played): Promise<boolean> {
  if (!user || user.previewedBy || isExternalRole(user.role) || meeting.workspaceId !== user.workspaceId) return false;
  if (meeting.ownerUserId === user.id) return true;
  if (!meeting.clientId) return false;
  try {
    await assertClientAccess(user, meeting.clientId);
    return true;
  } catch (e) {
    if (e instanceof ForbiddenError) return false;
    throw e;
  }
}

/** The recording, for playing. One you may not hear is a 404, the same as one that isn't there. */
export async function playableRecording(user: EffectiveUser, id: string): Promise<Played> {
  const m = await prisma.meeting.findFirst({
    where: { id, workspaceId: user.workspaceId, source: "FOUNDRY_OS" },
    select: { id: true, workspaceId: true, ownerUserId: true, clientId: true },
  });
  if (!m || !(await canPlay(user, m))) throw new OsIngestError("Unknown recording.", 404);
  return m;
}

/** A filed recording's sound, for the client's page (§481): whether this viewer has a player, and until when. */
export async function filedRecordingSound(user: EffectiveUser | null, meeting: Played & { source: string }) {
  if (meeting.source !== "FOUNDRY_OS") return null;
  if (!(await canPlay(user, meeting))) return { mine: false, allowed: false, audio: false, audioUntil: null };
  const upload = await prisma.osUpload.findFirst({ where: { meetingId: meeting.id }, select: { audioDeletedAt: true, audioDeleteAfter: true } });
  const audio = Boolean(upload && !upload.audioDeletedAt);
  return { mine: meeting.ownerUserId === user?.id, allowed: true, audio, audioUntil: audio ? (upload?.audioDeleteAfter?.toISOString() ?? null) : null };
}

/** Rename, file, name the speakers, mark moments, or any of them together. Answers with whichever changed. */
export async function changeRecording(actor: OsActor, id: string, change: { title?: string; clientId?: string | null; speakers?: Record<string, string>; bookmarks?: number[] }) {
  // Filing first: it is the one that can be refused, and then nothing has changed.
  const filed = change.clientId === undefined ? {} : await fileOsMeeting(actor, id, change.clientId);
  const renamed = change.title === undefined ? {} : await renameOsMeeting(actor, { meetingId: id }, change.title);
  const named = change.speakers === undefined ? {} : await nameOsSpeakers(actor, { meetingId: id }, change.speakers);
  const marked = change.bookmarks === undefined ? {} : await setOsBookmarks(actor, id, change.bookmarks);
  return { ...filed, ...renamed, ...named, ...marked };
}

export async function deleteRecording(user: EffectiveUser, id: string) {
  return deleteOsRecording(asRecorder(user), { meetingId: id });
}

export async function setRecordingActionDone(user: EffectiveUser, itemId: string, done: boolean) {
  return setOsActionItemDone(asRecorder(user), itemId, done);
}

/** Write the summary again after it failed. Only then: a second pass would replace ticked-off items. */
export async function retryRecordingSummary(user: EffectiveUser, id: string) {
  const actor = asRecorder(user);
  if (!canGenerateAi(user)) throw new ForbiddenError("You need the Use AI permission to write a summary.");
  const m = await getOsMeeting(actor, id);
  if (m.status !== "ERROR" && m.status !== "TRANSCRIBED") throw new OsIngestError("This recording doesn't need a new summary.", 409);
  const done = await analyseOsMeeting(m.id);
  if (!done.ok) throw new OsIngestError(done.reason, 422);
  return getOsMeeting(actor, id);
}
