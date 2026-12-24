/**
 * The Recordings page (§449): your own Foundry OS recordings, on the web. The same functions the
 * phone reads through (src/server/os/), so both show the same thing and every lookup is
 * by the caller's own user and workspace. Nobody opens anyone else's, Super Admins included.
 */

import { prisma } from "@/lib/prisma";
import { canGenerateAi, ForbiddenError, type EffectiveUser } from "@/server/auth/effective-user";
import { analyseOsMeeting } from "@/server/os/analysis";
import type { OsActor } from "@/server/os/auth";
import { deleteOsRecording, fileOsMeeting, filingClients, renameOsMeeting } from "@/server/os/filing";
import { OsIngestError } from "@/server/os/ingest";
import { getOsMeeting, listOsMeetings, setOsActionItemDone } from "@/server/os/meetings";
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

/**
 * A filed recording's sound, for the client's page (§481): only for whoever made it. Everyone else
 * on the client reads the words and notes, and `mine: false` says why there is no player.
 */
export async function filedRecordingSound(user: EffectiveUser | null, meeting: { id: string; source: string; ownerUserId: string | null; workspaceId: string }) {
  if (meeting.source !== "FOUNDRY_OS") return null;
  if (!user || user.previewedBy || meeting.ownerUserId !== user.id || meeting.workspaceId !== user.workspaceId) return { mine: false, audio: false, audioUntil: null };
  const upload = await prisma.osUpload.findFirst({ where: { meetingId: meeting.id }, select: { audioDeletedAt: true, audioDeleteAfter: true } });
  const audio = Boolean(upload && !upload.audioDeletedAt);
  return { mine: true, audio, audioUntil: audio ? (upload?.audioDeleteAfter?.toISOString() ?? null) : null };
}

/** Rename, file, name the speakers, or any of them together. Answers with whichever changed. */
export async function changeRecording(actor: OsActor, id: string, change: { title?: string; clientId?: string | null; speakers?: Record<string, string> }) {
  // Filing first: it is the one that can be refused, and then nothing has changed.
  const filed = change.clientId === undefined ? {} : await fileOsMeeting(actor, id, change.clientId);
  const renamed = change.title === undefined ? {} : await renameOsMeeting(actor, { meetingId: id }, change.title);
  const named = change.speakers === undefined ? {} : await nameOsSpeakers(actor, { meetingId: id }, change.speakers);
  return { ...filed, ...renamed, ...named };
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
