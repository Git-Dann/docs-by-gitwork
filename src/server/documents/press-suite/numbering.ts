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
import { allocateDocumentNumber } from "@/server/documents";

/** The highest sequence number in `numbers` that matches `PREFIX-YEAR-NNN`, or 0. */
export function highestInSeries(numbers: (string | null)[], prefix: string, year: number): number {
  const re = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  let max = 0;
  for (const n of numbers) {
    const m = n ? re.exec(n) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export function formatSeriesNumber(prefix: string, year: number, n: number): string {
  return `${prefix}-${year}-${String(n).padStart(3, "0")}`;
}

export async function nextPrefixNumber(workspaceId: string, prefix: string, attempt = 0, now = new Date()): Promise<string> {
  const year = now.getFullYear();
  const rows = await prisma.document.findMany({
    where: { workspaceId, documentNumber: { startsWith: `${prefix}-${year}-` } },
    select: { documentNumber: true },
  });
  return formatSeriesNumber(prefix, year, highestInSeries(rows.map((r) => r.documentNumber), prefix, year) + 1 + attempt);
}

export async function allocateSuiteNumber(workspaceId: string, template: SuiteTemplate, attempt = 0): Promise<string> {
  return "documentType" in template.series
    ? allocateDocumentNumber(workspaceId, template.series.documentType)
    : nextPrefixNumber(workspaceId, template.series.prefix, attempt);
}
