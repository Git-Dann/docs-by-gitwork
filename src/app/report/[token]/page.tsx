import { notFound } from "next/navigation";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { serializePulseScan, pulseInclude } from "@/server/pulse";
import { poweredByLabel } from "@/lib/workspace-identity";
import { accentCssFor, loadWorkspaceBrand } from "@/server/workspace-identity";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import type { PulseScanRecord } from "@/types/pulse";
import { PulseReportView } from "@/components/pulse/pulse-report-view";

// A shared report is immutable once the scan completes, so it's cached per token
// (tag `pulse-report-<token>`). The share/unshare route revalidates that tag, and
// a 5-min TTL bounds staleness if a revalidate is ever missed — so an un-shared
// link stops resolving promptly instead of re-querying the DB on every hit.
const loadSharedReport = (token: string): Promise<PulseScanRecord | null> =>
  unstable_cache(
    async () => {
      const record = await prisma.pulseScan.findUnique({
        where: { shareToken: token, isShared: true },
        include: pulseInclude,
      });
      return record ? serializePulseScan(record) : null;
    },
    ["pulse-report", token],
    { tags: [`pulse-report-${token}`], revalidate: 300 },
  )();

/** The workspace a shared scan belongs to. */
async function scanWorkspaceId(token: string): Promise<string | null> {
  if (!token) return null;
  const row = await prisma.pulseScan.findUnique({ where: { shareToken: token }, select: { workspaceId: true } });
  return row?.workspaceId ?? null;
}

// ─── Metadata ───────────────────────────────────────────────────────────────

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const scan = await loadSharedReport(token);
  // Share links are private — never let them get indexed.
  const robots = { index: false, follow: false } as const;
  if (!scan) return { title: "Report not found — Gitwork Pulse", robots };
  // The business that shared it (§271). Gitwork's report reads exactly as before.
  const { identity } = await loadWorkspaceBrand(await scanWorkspaceId(token));
  if (!identity.isGitwork) {
    return {
      title: `${scan.projectName} — ${identity.companyName} Pulse Report`,
      description: `Technical audit for ${scan.projectName}. Health score: ${scan.healthScore ?? "—"}/100.`,
      robots,
    };
  }
  return {
    title: `${scan.projectName} — Gitwork Pulse Report`,
    description: `Technical audit for ${scan.projectName}. Health score: ${scan.healthScore ?? "—"}/100. Powered by Gitwork Pulse.`,
    robots,
  };
}

export default async function PublicReportPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!token || token.length < 20) notFound();

  const scan = await loadSharedReport(token);
  if (!scan) notFound();

  // Brand the cover (+ the PDF, which renders this page) with the logo of the workspace the SCAN
  // belongs to. This read `prisma.workspace.findFirst()` with no `where`, i.e. whichever workspace
  // the database returned first, so every business's report wore the same logo (§271).
  const { identity, documentBranding } = await loadWorkspaceBrand(await scanWorkspaceId(token));
  const brandLogoUrl = (documentBranding.brandLogoUrl ?? "").trim() || undefined;
  const brand = identity.isGitwork
    ? undefined
    : {
        companyName: identity.companyName,
        href: identity.legal.url || (identity.legal.email ? `mailto:${identity.legal.email}` : ""),
        poweredBy: poweredByLabel(identity),
      };

  return (
    <>
      <BrandAccentStyle css={accentCssFor(identity)} />
      <PulseReportView scan={scan} brandLogoUrl={brandLogoUrl} brand={brand} />
    </>
  );
}
