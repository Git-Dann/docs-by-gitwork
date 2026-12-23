// Filing, renaming and deleting your own recording (§449), from the phone or the Recordings page.

import { prisma } from "@/lib/prisma";
import { canSeeAllClients, type EffectiveUser } from "@/server/auth/effective-user";
import { deleteStoredUpload } from "@/server/blob-storage";
import { assertClientAccess } from "@/server/client-assignments";
import { removeSourceFacts } from "@/server/client-facts/extract";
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
  if (!(await reassignMeetingClient(actor.workspaceId, own.id, clientId, actor.userId))) throw new OsIngestError("Unknown client.", 422);
  if (own.clientId && own.clientId !== clientId) await forgetSource(actor.workspaceId, own.id);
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
async function forgetSource(workspaceId: string, meetingId: string) {
  await removeSourceFacts(workspaceId, "meeting", [meetingId]);
  await prisma.knowledgeChunk.deleteMany({ where: { workspaceId, sourceType: "meeting", sourceId: meetingId } });
}

/** Rename one of your own recordings, by its id or by the upload id the phone holds. */
export async function renameOsMeeting(actor: OsActor, where: { meetingId: string } | { uploadId: string }, title: string) {
  const byId = "meetingId" in where ? { id: where.meetingId } : { osUpload: { id: where.uploadId } };
  const { count } = await prisma.meeting.updateMany({ where: { ...byId, ...ownOsMeetings(actor) }, data: { title } });
  if (!count) throw new OsIngestError("Unknown recording.", 404);
  return { title };
}

/**
 * Delete one of your own recordings for good: audio, transcript, notes and action items, and what
 * was learned from it for a client. Board tasks made from it stay. `deleted: false` means there is
 * none of yours by that id, and says nothing about anyone else's.
 */
export async function deleteOsRecording(actor: OsActor, where: { meetingId: string } | { uploadId: string }) {
  const mine = { userId: actor.userId, workspaceId: actor.workspaceId };
  const found = await prisma.osUpload.findFirst({ where: { ...("meetingId" in where ? { meetingId: where.meetingId } : { id: where.uploadId }), ...mine }, select: { id: true } });
  const gone = await prisma.$transaction(
    async (tx) => {
      // Locked, then read: an upload still arriving can't add a segment or become a meeting behind this.
      if (found) await tx.$queryRaw`SELECT "id" FROM "OsUpload" WHERE "id" = ${found.id} FOR UPDATE`;
      const upload = found ? await tx.osUpload.findFirst({ where: { id: found.id, ...mine }, select: { id: true, meetingId: true, segments: { select: { storageKey: true } } } }) : null;
      const wanted = "meetingId" in where ? where.meetingId : upload?.meetingId;
      const meeting = wanted ? await tx.meeting.findFirst({ where: { id: wanted, ...ownOsMeetings(actor) }, select: { id: true } }) : null;
      if (!upload && !meeting) return null;
      // The audio goes first. If the bucket won't, the rows stay, so it can be tried again: once
      // they're gone nothing knows the keys, and we'd have said it was deleted when it wasn't.
      const keys = (upload?.segments ?? []).map((s) => s.storageKey);
      for (let i = 0; i < keys.length; i += 10) {
        const done = await Promise.all(keys.slice(i, i + 10).map((k) => deleteStoredUpload(k)));
        if (done.includes(false)) throw new OsIngestError("The audio couldn't be deleted just now, so the recording is still here. Try again.", 503);
      }
      if (meeting) await tx.meeting.deleteMany({ where: { id: meeting.id } });
      if (upload) await tx.osUpload.deleteMany({ where: { id: upload.id } });
      return { meetingId: meeting?.id ?? null };
    },
    { timeout: 60_000 },
  );
  if (!gone) return { deleted: false };
  // The daily sweep does this too, should it not finish here.
  if (gone.meetingId) await forgetSource(actor.workspaceId, gone.meetingId);
  return { deleted: true };
}
