/**
 * Numbers for business-suite documents (§337).
 *
 * A template that shares a Blocks type (proposal, SOW, NDA…) takes that type's counter, so a Press
 * SOW and a Blocks SOW never get the same number. A template with its own prefix (INV, QUO, CN…)
 * is numbered after the highest number already used with that prefix this year in the workspace:
 * invoices must run in one unbroken sequence, and the highest existing number is the truth even
 * if a document was renamed or deleted.
 *
 * `Document.documentNumber` is unique across the whole table, so the caller retries on a clash
 * (two people creating an invoice at the same moment) with `nextPrefixNumber(…, attempt)`.
 */

import { prisma } from "@/lib/prisma";
import type { SuiteTemplate } from "@/lib/press-suite";
import { highestInSeries } from "@/lib/document-number";
import { allocateDocumentNumber, skipCounterPastTakenNumbers } from "@/server/documents";

export { highestInSeries };

export function formatSeriesNumber(prefix: string, year: number, n: number): string {
  return `${prefix}-${year}-${String(n).padStart(3, "0")}`;
}

/**
 * The first try follows the workspace's own sequence. A retry (`attempt` ≥ 1) means the number
 * was taken, possibly by ANOTHER business, since the column is unique table-wide (see
 * `createWithDocumentNumber` in documents.ts for the schema fix this stands in for). So a retry
 * numbers after the highest number any workspace holds in the series, not just this one: stepping
 * by `attempt` within the workspace could walk straight into the other business's numbers again.
 */
export async function nextPrefixNumber(workspaceId: string, prefix: string, attempt = 0, now = new Date()): Promise<string> {
  const year = now.getFullYear();
  const rows = await prisma.document.findMany({
    where: { ...(attempt === 0 ? { workspaceId } : {}), documentNumber: { startsWith: `${prefix}-${year}-` } },
    select: { documentNumber: true },
  });
  const highest = highestInSeries(rows.map((r) => r.documentNumber), prefix, year);
  return formatSeriesNumber(prefix, year, highest + 1 + Math.max(0, attempt - 1));
}

export async function allocateSuiteNumber(workspaceId: string, template: SuiteTemplate, attempt = 0): Promise<string> {
  if ("documentType" in template.series) {
    // A retry moves the shared counter past every number already taken in the series, in any
    // workspace, before claiming the next one.
    if (attempt > 0) await skipCounterPastTakenNumbers(workspaceId, template.series.documentType);
    return allocateDocumentNumber(workspaceId, template.series.documentType);
  }
  return nextPrefixNumber(workspaceId, template.series.prefix, attempt);
}
