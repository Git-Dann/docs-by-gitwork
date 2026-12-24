import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { PulseReportView } from "@/components/pulse/pulse-report-view";
import { reportBrand } from "@/lib/workspace-identity";
import { pageUser } from "@/server/auth/page-user";
import { assertPulseScanAccess, getPulseScan } from "@/server/pulse";
import { getReportDecisions } from "@/server/pulse-findings";
import { assignedClientIds } from "@/server/tasks";
import { accentCssFor, loadWorkspaceBrand } from "@/server/workspace-identity";
import { requestWorkspaceId } from "@/server/workspaces/scope";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";

/**
 * The report as the client will see it, before it is shared. The same view as /report/[token]
 * and the PDF: this page used to be a design of its own, with its own words and its own counts.
 */
export default async function PulseReportPage({ params }: { params: Promise<{ scanId: string }> }) {
  const { scanId } = await params;
  // Same rules as GET /api/pulse/scans/[scanId]: the caller's own workspace, and only a scan
  // they may see. The page used to print any scan in Gitwork's workspace given its id.
  const user = await pageUser();
  if (!user) return null; // a link preview: the page's title and image, and nothing in it
  try {
    await assertPulseScanAccess(user, scanId, async () => assignedClientIds(user));
  } catch {
    notFound();
  }
  const workspaceId = await requestWorkspaceId(user);
  const scan = await getPulseScan(scanId, workspaceId);
  if (!scan || scan.status !== "COMPLETED") notFound();

  const { identity, documentBranding } = await loadWorkspaceBrand(workspaceId);
  const brandLogoUrl = (documentBranding.brandLogoUrl ?? "").trim() || undefined;

  return (
    <>
      <BrandAccentStyle css={accentCssFor(identity)} />
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-2.5 sm:px-6 print:hidden">
        <Link href={`/app/pulse/${scanId}`} className="text-sm text-[var(--text-3)] hover:text-[var(--text-1)]">← Back to scan</Link>
        <PrintButton />
      </div>
      <PulseReportView scan={scan} brandLogoUrl={brandLogoUrl} brand={reportBrand(identity)} decided={await getReportDecisions(scan.id)} imageBase={`/api/pulse/scans/${scan.id}/images`} />
    </>
  );
}
