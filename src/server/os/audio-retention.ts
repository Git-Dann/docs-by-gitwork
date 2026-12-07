// Foundry OS audio is kept for 30 days after the upload completes, then deleted. The meeting,
// its transcript and analysis stay. Runs inside the daily RETENTION_SWEEP job, beside the
// Dispatch chat purge, because it is a delete rather than a tier-down to a cold store.

import { prisma } from "@/lib/prisma";
import { deleteStoredUpload } from "@/server/blob-storage";

export type AudioPurgeResult = { uploads: number; segments: number };

export async function purgeExpiredOsAudio(opts: { now?: Date; batchLimit?: number } = {}): Promise<AudioPurgeResult> {
  const now = opts.now ?? new Date();
  const due = await prisma.osUpload.findMany({
    where: { audioDeleteAfter: { lte: now }, audioDeletedAt: null },
    orderBy: { audioDeleteAfter: "asc" },
    take: opts.batchLimit ?? 100,
    select: { id: true, segments: { select: { id: true, storageKey: true } } },
  });

  let segments = 0;
  for (const upload of due) {
    for (const s of upload.segments) await deleteStoredUpload(s.storageKey);
    // Keep the segment rows (index, size, hash) as the record of what was verified; only the
    // bytes go. The bucket objects were deleted above, best-effort, and the column is cleared here.
    await prisma.$transaction([
      prisma.osUploadSegment.updateMany({ where: { uploadId: upload.id }, data: { data: null, storageKey: null } }),
      prisma.osUpload.update({ where: { id: upload.id }, data: { audioDeletedAt: now } }),
    ]);
    segments += upload.segments.length;
  }
  return { uploads: due.length, segments };
}
