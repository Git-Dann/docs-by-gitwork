/**
 * The pictures a scan took, in the database.
 *
 * At most about 1.5 MB a scan (page-shots.ts), and only the newest few scans of each target keep
 * theirs: a picture is for fixing what the latest scan found. A scan whose report is shared keeps
 * its pictures while it is recent, because the report shows them. A scan without pictures loses
 * nothing else: every finding still has its words, selector and measured value.
 */
import { prisma } from "@/lib/prisma";
import { targetKey } from "@/lib/pulse-projects";
import type { CapturedImage } from "@/types/pulse-evidence";

/** Scans of one target that keep their pictures. */
export const KEEP_SCANS = 5;
/** Older than this, shared or not, the pictures go. */
export const KEEP_DAYS = 180;

export interface ImageHolder {
  id: string;
  inputUrl: string | null;
  inputGithubRepo: string | null;
  projectName: string;
  inputType: string;
  isShared: boolean;
  createdAt: Date;
}

/** Which scans should lose their pictures. Pure. */
export function scansToPrune(holders: ImageHolder[], now: Date): string[] {
  const oldest = now.getTime() - KEEP_DAYS * 86_400_000;
  const kept = new Map<string, number>();
  const prune: string[] = [];
  for (const s of [...holders].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())) {
    if (s.createdAt.getTime() < oldest) { prune.push(s.id); continue; }
    const key = targetKey(s);
    const n = kept.get(key) ?? 0;
    if (n < KEEP_SCANS) kept.set(key, n + 1);
    else if (!s.isShared) prune.push(s.id);
  }
  return prune;
}

/** Replace a scan's pictures with this run's, then drop the ones nobody needs any more. */
export async function saveScanImages(scanId: string, workspaceId: string, images: CapturedImage[]): Promise<void> {
  await prisma.$transaction([
    prisma.pulseScanImage.deleteMany({ where: { scanId } }),
    ...(images.length
      ? [prisma.pulseScanImage.createMany({
          data: images.map((i) => ({ scanId, workspaceId, shotKey: i.key, page: i.page, pageUrl: i.pageUrl.slice(0, 2_000), width: i.width, height: i.height, contentType: i.contentType, bytes: new Uint8Array(i.bytes) })),
        })]
      : []),
  ]);
  if (images.length === 0) return;
  const holders = await prisma.pulseScan.findMany({
    where: { workspaceId, images: { some: {} } },
    select: { id: true, inputUrl: true, inputGithubRepo: true, projectName: true, inputType: true, isShared: true, createdAt: true },
  });
  const prune = scansToPrune(holders, new Date());
  if (prune.length) await prisma.pulseScanImage.deleteMany({ where: { workspaceId, scanId: { in: prune } } });
}

/**
 * Drop every picture past the age limit. Saving a scan's pictures tidies that business's old ones,
 * so one that stopped scanning kept its own for good.
 */
export async function pruneOldImages(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.pulseScanImage.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } });
  return count;
}

/** One picture as a response, or null. The caller has already checked who is asking. */
export async function scanImageResponse(scanId: string, key: string): Promise<Response | null> {
  if (!/^\d{1,2}-\d{2,4}$/.test(key)) return null;
  const image = await prisma.pulseScanImage.findFirst({ where: { scanId, shotKey: key }, select: { bytes: true, contentType: true } });
  if (!image) return null;
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.contentType === "image/webp" ? "image/webp" : "application/octet-stream",
      "Content-Length": String(image.bytes.byteLength),
      // Private: whoever may open the scan or the report, and no shared cache in between. Short,
      // because a retried scan replaces its pictures at the same address.
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
