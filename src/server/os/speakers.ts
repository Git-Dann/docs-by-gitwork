// Naming the voices in your own recording (§453), from the phone or the Recordings page.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { labelChanges, nameVoices, swapLabels, voices } from "@/lib/speakers";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { ownOsMeetings } from "@/server/os/meetings";
import { flattenTranscript, type TranscriptEntry } from "@/server/os/transcript";

/**
 * Names voices, by voice id. The transcript changes, and so do the notes already written from it,
 * where they say "Speaker 1". Once a voice has a name, a second change leaves the notes' prose
 * alone: "Sam" in a sentence may not be the Sam who was speaking.
 */
export async function nameOsSpeakers(actor: OsActor, where: { meetingId: string } | { uploadId: string }, names: Record<string, string>) {
  const byId = "meetingId" in where ? { id: where.meetingId } : { osUpload: { id: where.uploadId } };
  const own = await prisma.meeting.findFirst({ where: { ...byId, ...ownOsMeetings(actor) }, select: { id: true } });
  if (!own) throw new OsIngestError("Unknown recording.", 404);
  return prisma.$transaction(async (tx) => {
    // Locked: a summary finishing now would otherwise be overwritten with the one read here.
    await tx.$queryRaw`SELECT "id" FROM "Meeting" WHERE "id" = ${own.id} FOR UPDATE`;
    const m = await tx.meeting.findUniqueOrThrow({
      where: { id: own.id },
      select: { transcriptData: true, summary: true, decisions: true, analysis: true, actionItems: { select: { id: true, title: true, text: true, owner: true } } },
    });
    const before = (m.transcriptData ?? []) as unknown as TranscriptEntry[];
    if (!before.length) throw new OsIngestError("There's no transcript to name anyone in yet.", 409);
    const after = nameVoices(before, names);
    const changes = labelChanges(before, after);
    const notes = swapLabels({ summary: m.summary, decisions: m.decisions, analysis: m.analysis }, changes);
    await tx.meeting.update({
      where: { id: own.id },
      data: {
        transcriptData: after as unknown as Prisma.InputJsonValue,
        transcriptText: flattenTranscript(after),
        ...(changes.size && m.summary ? { summary: notes.summary } : {}),
        ...(changes.size && m.decisions ? { decisions: notes.decisions as Prisma.InputJsonValue } : {}),
        ...(changes.size && m.analysis ? { analysis: notes.analysis as Prisma.InputJsonValue } : {}),
      },
    });
    for (const a of m.actionItems) {
      const next = swapLabels({ title: a.title, text: a.text, owner: a.owner }, changes);
      if (next.title !== a.title || next.text !== a.text || next.owner !== a.owner) await tx.meetingActionItem.update({ where: { id: a.id }, data: next });
    }
    return { speakers: voices(after) };
  });
}
