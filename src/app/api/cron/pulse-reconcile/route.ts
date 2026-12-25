import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { prisma } from "@/lib/prisma";
import { pruneOldImages } from "@/server/pulse-evidence/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// A scan runs inside the app's own process, and nothing there stops it after a set time:
// `maxDuration` is only enforced on hosts that run functions, not on our own server. A big site
// read with its code can honestly take several minutes. One still RUNNING long after that lost
// its process to a deploy or a crash. This is what tidies it up.
//
// Because AI is decoupled from the deterministic checks, recovery is graceful:
//   - died AFTER checksCompletedAt  → checks + score are saved and usable, only
//     the AI synthesis is missing → mark COMPLETED with an aiError note (salvage).
//   - died BEFORE checksCompletedAt → nothing useful persisted → mark FAILED so
//     the user can retry.
//
// Every 15 minutes (deploy/crontab). It was daily while production ran on Vercel Hobby, so an
// orphaned scan could show RUNNING for up to a day.
// It was 6 minutes, which failed slow scans that were still working.
const STALE_AFTER_MS = 15 * 60 * 1000;
const BATCH = 50;

export async function GET(request: NextRequest) {
  try {
    assertCron(request);

    const cutoff = new Date(Date.now() - STALE_AFTER_MS);
    const stale = await prisma.pulseScan.findMany({
      where: { status: "RUNNING", startedAt: { lt: cutoff } },
      select: { id: true, checksCompletedAt: true, agentData: true },
      take: BATCH,
    });

    let salvaged = 0;
    let failed = 0;

    for (const scan of stale) {
      if (scan.checksCompletedAt) {
        // Checks are done & persisted — only AI is missing. Salvage as COMPLETED.
        const prevAgentData = (scan.agentData as Record<string, unknown> | null) ?? {};
        await prisma.pulseScan.updateMany({
          where: { id: scan.id, status: "RUNNING" },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            agentData: {
              ...prevAgentData,
              aiError:
                "AI analysis didn't finish in time — your checks and health score are complete. Re-run the AI analysis from the scan page.",
            } as unknown as object,
          },
        });
        salvaged++;
      } else {
        await prisma.pulseScan.updateMany({
          where: { id: scan.id, status: "RUNNING" },
          data: {
            status: "FAILED",
            completedAt: new Date(),
            errorCode: "TIMEOUT",
            errorMessage: "Scan stalled before completing and was automatically cancelled. Please retry.",
          },
        });
        failed++;
      }
    }

    // Privacy + hygiene: prune expired raw public lite-scan rows (captured leads
    // are kept — they're the business record). Each PulseLiteScan sets expiresAt
    // on creation.
    const pruned = await prisma.pulseLiteScan.deleteMany({ where: { expiresAt: { lt: new Date() } } });

    const prunedImages = await pruneOldImages().catch((e) => { console.warn(`[pulse] old pictures not cleared: ${(e as Error).name}`); return 0; });

    return apiOk({ checked: stale.length, salvaged, failed, prunedLiteScans: pruned.count, prunedImages });
  } catch (error) {
    return fromError(error);
  }
}
