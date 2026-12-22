import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getPulseScan, requireScanAccess } from "@/server/pulse";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { runBrowserAgent } from "@/server/pulse-agents/browser-agent";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { detectStoreTarget } from "@/lib/pulse-store-url";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  try {
    const { scanId } = await params;
    // This WRITES checks and agent data into the scan, so seeing the scan is not enough:
    // the same grant as every other Pulse write.
    assertCan(await getEffectiveUserOrNull(request), canManagePulse, "run browser analysis");
    await requireScanAccess(request, scanId);
    const scan = await getPulseScan(scanId, await workspaceIdForRequest(request));
    if (!scan) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("Scan must be completed first.", 400);

    // Lighthouse measures a web page. A store listing is Apple's or Google's page, and a
    // repository's homepage field is metadata, not the scanned artefact — scan that site
    // separately rather than grafting its results onto this scan.
    if (scan.inputType !== "URL" || !scan.inputUrl) {
      return apiError("Browser analysis runs on a website scan. Scan the site's URL to include it.", 400);
    }
    if (detectStoreTarget(scan.inputUrl)) {
      return apiError("Browser analysis does not apply to a store listing — it would measure the store's page, not the app.", 400);
    }
    const url = scan.inputUrl;

    const result = await runBrowserAgent(url);
    if (!result.insights) {
      // Say why it failed (quota, timeout, Lighthouse could not load the page), not a guess (§430).
      return apiError(`Browser analysis returned no data: ${result.collectorError ?? "PageSpeed Insights gave no result"}.`, 502);
    }
    const workspaceId = await workspaceIdForRequest(request);

    // §430: two runs at once used to read the same stale check list, so both added the same
    // rows, and each wrote agentData from its own read, so one run's fields were lost. One
    // transaction, serialised per scan by an advisory lock (no schema change), re-reads both
    // inside the lock and writes only what is still missing.
    const newChecks = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pulse-run-browser:${scanId}`}))`;

      const current = await tx.pulseScan.findFirst({
        where: { id: scanId, workspaceId },
        select: { agentData: true, checks: { select: { checkKey: true } } },
      });
      if (!current) throw Object.assign(new Error("Scan not found."), { status: 404 });

      const prev = (current.agentData as Record<string, unknown> | null) ?? {};
      await tx.pulseScan.update({
        where: { id: scanId },
        data: {
          agentData: { ...prev, browserInsights: result.insights } as unknown as Prisma.InputJsonValue,
        },
      });

      // Only the checks the scan doesn't already have are added, and that is the number
      // reported back.
      const existingCheckKeys = new Set(current.checks.map((c) => c.checkKey));
      const toAdd = result.checks.filter((c) => !existingCheckKeys.has(c.checkKey));
      if (toAdd.length > 0) {
        await tx.pulseScanCheck.createMany({
          data: toAdd.map((check, i) => ({
            scanId,
            category: check.category,
            checkKey: check.checkKey,
            label: check.label,
            status: check.status,
            detail: check.detail ?? null,
            evidence: check.evidence ?? null,
            sortOrder: current.checks.length + i,
          })),
        });
      }
      return toAdd;
    });

    return apiOk({
      insights: result.insights,
      checksAdded: newChecks.length,
      ...(result.collectorError ? { collectorError: result.collectorError } : {}),
    });
  } catch (error) {
    return fromError(error);
  }
}
