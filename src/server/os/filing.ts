// Filing, renaming and deleting your own recording (§449), from the phone or the Recordings page.

import { prisma } from "@/lib/prisma";
import { canSeeAllClients, type EffectiveUser } from "@/server/auth/effective-user";
import { deleteStoredUpload } from "@/server/blob-storage";
import { assertClientAccess } from "@/server/client-assignments";
import { reassignMeetingClient } from "@/server/meetings";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { CLIENT, ownOsMeetings } from "@/server/os/meetings";
import { assignedClientIds } from "@/server/tasks";

/** The clients this person can file a recording under: the ones they can open in Portal. */
export async function filingClients(user: EffectiveUser) {
  return prisma.workspaceClient.findMany({
    where: { workspaceId: user.workspaceId, hidden: false, ...(canSeeAllClients(user) ? {} : { id: { in: await assignedClientIds(user) } }) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, slug: true },
  });
}

/**
 * File one of your own recordings under a client, or take it back with null (§449). Filed, its
 * notes show on that client's page to everyone who can open it. The client's wiki still needs
 * someone to share it there.
 */
export async function fileOsMeeting(actor: OsActor, meetingId: string, clientId: string | null) {
  if (clientId !== null) await assertClientAccess(actor.user, clientId);
  const own = await prisma.meeting.findFirst({ where: { id: meetingId, ...ownOsMeetings(actor) }, select: { id: true, clientId: true } });
  if (!own) throw new OsIngestError("Unknown recording.", 404);
  if (!(await reassignMeetingClient(actor.workspaceId, own.id, clientId, actor.userId))) throw new OsIngestError("Unknown client.", 404);
  if (own.clientId && own.clientId !== clientId) await prisma.$transaction(forgetSource(actor.workspaceId, own.id));
  const m = await prisma.meeting.findUnique({ where: { id: own.id }, select: { client: CLIENT } });
  return { client: m?.client ?? null };
}

/** The same, by the upload id the phone holds. There is no meeting to file until the upload is complete. */
export async function fileOsUpload(actor: OsActor, uploadId: string, clientId: string | null) {
  const upload = await prisma.osUpload.findFirst({
    where: { id: uploadId, userId: actor.userId, workspaceId: actor.workspaceId },
    select: { meetingId: true },
  });
  if (!upload) throw new OsIngestError("Unknown upload.", 404);
  if (!upload.meetingId) throw new OsIngestError("This recording hasn't finished uploading.", 409);
  return fileOsMeeting(actor, upload.meetingId, clientId);
}

/** What was learned from a recording for a client: its facts and its search passages. Loose ids, so nothing cascades. */
const forgetSource = (workspaceId: string, meetingId: string) => {
  const where = { workspaceId, sourceType: "meeting", sourceId: meetingId };
  return [prisma.clientFact.deleteMany({ where }), prisma.knowledgeChunk.deleteMany({ where })];
};

/** Rename one of your own recordings, by its id or by the upload id the phone holds. */
export async function renameOsMeeting(actor: OsActor, where: { meetingId: string } | { uploadId: string }, title: string) {
  const byId = "meetingId" in where ? { id: where.meetingId } : { osUpload: { id: where.uploadId } };
  const { count } = await prisma.meeting.updateMany({ where: { ...byId, ...ownOsMeetings(actor) }, data: { title } });
  if (!count) throw new OsIngestError("Unknown recording.", 404);
  return { title };
}

/**
 * Delete one of your own recordings for good: audio, transcript, notes and action items, and what
 * was learned from it for a client. Board tasks made from it stay. Saying `deleted: false` for one
 * that isn't there (or isn't yours) lets the phone ask twice, and tells it nothing about anyone else's.
 */
export async function deleteOsRecording(actor: OsActor, where: { meetingId: string } | { uploadId: string }) {
  const upload = await prisma.osUpload.findFirst({
    where: { ...("meetingId" in where ? { meetingId: where.meetingId } : { id: where.uploadId }), userId: actor.userId, workspaceId: actor.workspaceId },
    select: { id: true, meetingId: true, segments: { select: { storageKey: true } } },
  });
  const wanted = "meetingId" in where ? where.meetingId : upload?.meetingId;
  const meeting = wanted ? await prisma.meeting.findFirst({ where: { id: wanted, ...ownOsMeetings(actor) }, select: { id: true } }) : null;
  if (!upload && !meeting) return { deleted: false };
  await prisma.$transaction([
    ...(meeting ? [...forgetSource(actor.workspaceId, meeting.id), prisma.meeting.deleteMany({ where: { id: meeting.id } })] : []),
    ...(upload ? [prisma.osUpload.deleteMany({ where: { id: upload.id } })] : []),
  ]);
  // The rows are gone first, so a bucket that won't answer never leaves half a recording on show.
  for (const s of upload?.segments ?? []) await deleteStoredUpload(s.storageKey);
  return { deleted: true };
}
