// What the phone shows: the recorder's own Foundry OS meetings, in full (summary, analysis,
// action items, speaker-labelled transcript). Scoped to the caller's user and workspace; another
// person's id is a 404.

import { prisma } from "@/lib/prisma";
import type { OsActor } from "@/server/os/auth";
import { wordsAt } from "@/lib/recordings";
import { OsIngestError } from "@/server/os/ingest";
import type { TranscriptEntry } from "@/server/os/transcript";

export const ownOsMeetings = (actor: OsActor) => ({ workspaceId: actor.workspaceId, ownerUserId: actor.userId, source: "FOUNDRY_OS" as const });

export const CLIENT = { select: { id: true, name: true, slug: true } } as const;

export async function listOsMeetings(actor: OsActor, limit = 50) {
  return prisma.meeting.findMany({
    where: ownOsMeetings(actor),
    orderBy: { startedAt: "desc" },
    take: Math.min(Math.max(limit, 1), 200),
    select: { id: true, title: true, startedAt: true, durationMs: true, status: true, summary: true, client: CLIENT, osUpload: { select: { id: true } } },
  });
}

export async function getOsMeeting(actor: OsActor, id: string) {
  const m = await prisma.meeting.findFirst({
    where: { id, ...ownOsMeetings(actor) },
    select: {
      id: true, title: true, startedAt: true, durationMs: true, status: true, summary: true, decisions: true,
      analysis: true, transcriptData: true, summaryError: true, client: CLIENT,
      actionItems: { select: { id: true, title: true, text: true, owner: true, dueDate: true, done: true }, orderBy: { createdAt: "asc" } },
      osUpload: { select: { id: true, audioDeleteAfter: true, audioDeletedAt: true, bookmarks: true } },
    },
  });
  if (!m) throw new OsIngestError("Unknown meeting.", 404);
  const { bookmarks = [], ...osUpload } = m.osUpload ?? {};
  const said = (m.transcriptData as TranscriptEntry[] | null) ?? [];
  return { ...m, osUpload: m.osUpload && osUpload, bookmarks: bookmarks.map((at) => ({ at, words: wordsAt(said, at / 1000) })) };
}

export async function setOsActionItemDone(actor: OsActor, itemId: string, done: boolean) {
  const item = await prisma.meetingActionItem.findFirst({ where: { id: itemId, meeting: ownOsMeetings(actor) }, select: { id: true } });
  if (!item) throw new OsIngestError("Unknown action item.", 404);
  return prisma.meetingActionItem.update({ where: { id: item.id }, data: { done }, select: { id: true, done: true } });
}

/** The moments marked while recording, replacing what was there (§492). */
export async function setOsBookmarks(actor: OsActor, meetingId: string, bookmarks: number[]) {
  const kept = [...new Set(bookmarks)].sort((a, b) => a - b);
  const set = await prisma.osUpload.updateMany({ where: { meetingId, userId: actor.userId, workspaceId: actor.workspaceId }, data: { bookmarks: kept } });
  if (!set.count) throw new OsIngestError("Unknown meeting.", 404);
  return { bookmarks: kept };
}
