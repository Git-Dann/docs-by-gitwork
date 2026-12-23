/**
 * Public, token-gated document view.
 *
 *   /docs/[token]  → renders any Document where shareToken === token and isShared === true.
 *
 * Replaces the legacy /preview/[id] route, which exposed documents by their internal ID and had
 * no on/off switch. The new route requires the workspace to mint a token via
 * `POST /api/documents/[id]/share` and can be revoked via DELETE on the same endpoint.
 *
 * Visually this page reuses the existing <ProposalPreview/> for now. Sprint 2 will replace the
 * proposal-specific cover with the unified <DocumentCover/> shared with Pulse reports.
 */

import { notFound } from "next/navigation";
import { buildDocumentFilename } from "@/lib/document-filename";
import { prisma } from "@/lib/prisma";
import { proposalInclude, serializeProposal } from "@/server/proposals";
import { forPublicDocument } from "@/server/documents/public-view";
import { ProposalPreview } from "@/components/proposals/proposal-preview";
import { DocsTracker } from "./view-beacon";
import { DocsAcceptBar } from "./accept-bar";
import { PublicComments } from "./public-comments";
import { DownloadPdfButton } from "./download-pdf-button";
import { PressShareViewer } from "./press-viewer";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { WorkspaceIdentityProvider } from "@/components/brand/workspace-identity-context";
import { documentPageCssFor, loadWorkspaceBrand } from "@/server/workspace-identity";
import { poweredByLabel, type WorkspaceIdentity } from "@/lib/workspace-identity";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ token: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

const DOC_TYPE_LABEL: Record<string, string> = {
  PROPOSAL: "Proposal",
  SLA: "Service Level Agreement",
  SOW: "Statement of Work",
  MSA: "Master Service Agreement",
  NDA: "Non-Disclosure Agreement",
  CO: "Change Order",
  DSA: "Data Sharing Agreement",
  OTHER: "Document",
};

export async function generateMetadata({ params }: PageProps) {
  const { token } = await params;
  // An unknown token has no workspace to name, so it reads as it always did.
  if (!token || token.length < 16) {
    return { title: "Document not found — Gitwork" };
  }

  const doc = await prisma.document.findFirst({
    where: { shareToken: token, isShared: true, archivedAt: null },
    select: {
      title: true,
      clientName: true,
      documentType: true,
      documentNumber: true,
      workspaceId: true,
    },
  });

  if (!doc) {
    return { title: "Document not found — Gitwork" };
  }

  // The business that sent it, not whoever is looking (§271). Gitwork's reads as before.
  const company = (await loadWorkspaceBrand(doc.workspaceId)).identity.companyName;
  const typeLabel = DOC_TYPE_LABEL[doc.documentType] ?? "Document";
  const prefix = doc.documentNumber ? `${doc.documentNumber} · ` : "";
  return {
    title: `${prefix}${doc.title} — ${company} ${typeLabel}`,
    description: doc.clientName
      ? `${typeLabel} prepared by ${company} for ${doc.clientName}.`
      : `${typeLabel} prepared by ${company}.`,
    robots: { index: false, follow: false },
  };
}

export default async function PublicDocumentPage({ params, searchParams }: PageProps) {
  const { token } = await params;
  if (!token || token.length < 16) notFound();

  // Print mode (used by the server-side PDF export): render just the document — no view-tracking
  // beacon, accept bar, comments, or CTA footer — so the PDF is clean and the export doesn't
  // register as a client "view".
  const printMode = (await searchParams)?.print === "1";

  const record = await prisma.document.findFirst({
    where: { shareToken: token, isShared: true, archivedAt: null },
    include: proposalInclude,
  });

  if (!record) notFound();

  const proposal = forPublicDocument(serializeProposal(record));
  // The document renders in ITS workspace's branding. The client hooks used to ask the API, which
  // answers for the viewer, and an anonymous viewer is Gitwork's: so every business's document
  // came out on Gitwork's letterhead. Resolved here from the record instead (§271).
  const { identity, documentBranding, docTheme } = await loadWorkspaceBrand(record.workspaceId);
  // The business's document colour and faces (§423). Null for Gitwork: its page is unchanged.
  const pageCss = documentPageCssFor(identity, docTheme);
  const themed = docTheme ? "" : undefined;

  // A Press document is a file, not sections (§338): it is drawn by the Press editor, read-only,
  // with each page tracked, and downloaded as the .docx it is. Print mode has nothing to print
  // for it, because the PDF route renders sections.
  if (record.documentType === "PRESS") {
    if (printMode) notFound();
    return (
      <main className="min-h-screen bg-[var(--surface-canvas)]">
        <BrandAccentStyle css={pageCss} />
        <DocsTracker token={token} />
        <header className="flex h-16 items-center justify-between gap-3 border-b border-[var(--border-2)] bg-[var(--surface-0)] px-4 sm:px-6">
          <div className="min-w-0">
            <p className="truncate font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
              {[identity.companyName, record.documentNumber].filter(Boolean).join("  ·  ")}
            </p>
            <h1 className="truncate text-[15px] font-semibold text-[var(--text-1)]">{record.title}</h1>
          </div>
          <a
            href={`/api/docs/${token}/file?download=1`}
            className="app-button app-button-secondary app-button-sm inline-flex shrink-0"
          >
            Download .docx
          </a>
        </header>
        <PressShareViewer token={token} />
      </main>
    );
  }

  if (printMode) {
    // Full-bleed for the server PDF: no white wrapper, no outer padding — the document's own
    // print CSS supplies the page inset and paints the cream to every edge.
    return (
      <main className="min-h-screen bg-[#f0eee8]">
        <BrandAccentStyle css={pageCss} />
        <div className="px-4 py-8 sm:px-6 print:p-0" data-business-theme={themed}>
          <WorkspaceIdentityProvider identity={identity} documentBranding={documentBranding}>
            <ProposalPreview
              proposal={proposal}
              showTableOfContents={false}
              frame={false}
              pageMode="paged"
              className="mx-auto w-full max-w-none"
            />
          </WorkspaceIdentityProvider>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--surface-canvas)]">
      <BrandAccentStyle css={pageCss} />
      <DocsTracker token={token} />
      {/* Let the client download the document as a PDF straight from the share link (fixed,
          print-hidden button top-right). */}
      <DownloadPdfButton token={token} filename={buildDocumentFilename(record)} />

      {/*
       * The cover (with Foundry logo, doc number, type label, dated) now comes from
       * <DocumentCover/> inside the proposal sections — so we don't need a separate header
       * strip. The cover IS the header. The "Talk to Gitwork" CTA below closes the page.
       */}
      <div className="px-4 py-8 sm:px-6 sm:py-12" data-business-theme={themed}>
        <WorkspaceIdentityProvider identity={identity} documentBranding={documentBranding}>
          <ProposalPreview
            proposal={proposal}
            showTableOfContents={false}
            frame
            trackSections
            pageMode="paged"
            className="mx-auto w-full max-w-none"
          />
        </WorkspaceIdentityProvider>
      </div>

      {/* Accept / decline — the in-page conversion event (proposals only; contracts use /sign). */}
      {record.documentType === "PROPOSAL" ? (
        <DocsAcceptBar
          token={token}
          companyName={identity.companyName}
          initialStatus={
            record.status === "ACCEPTED" ? "ACCEPTED" : record.status === "DECLINED" ? "DECLINED" : "PENDING"
          }
        />
      ) : null}

      <PublicComments token={token} />

      {/* CTA footer — same pattern as the Pulse public report. Gitwork's own pitch for Gitwork;
          another business gets a plain "talk to us" with its own contact (§271). */}
      {identity.isGitwork ? (
        <div className="border-t border-[var(--border-2)] bg-white">
          <div className="mx-auto max-w-[920px] px-4 py-12 text-center sm:px-6">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[1.2px] text-[var(--brand-700)]">
              POWERED BY FOUNDRY
            </p>
            <h2 className="mt-3 font-[family-name:var(--font-display)] text-[32px] font-normal leading-[1.15] tracking-[-0.5px] text-[var(--text-1)] sm:text-[40px]">
              From prompt <em>to production.</em>
            </h2>
            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[var(--text-3)]">
              Gitwork specialises in taking AI-built apps from prototype to production-ready,
              shippable products.
            </p>
            <div className="mt-6">
              <a
                href="https://gitwork.co.uk"
                target="_blank"
                rel="noopener noreferrer"
                className="app-button app-button-primary app-button-md inline-flex"
              >
                Talk to Gitwork
              </a>
            </div>
          </div>
        </div>
      ) : (
        <OtherBusinessFooter identity={identity} />
      )}
    </main>
  );
}

function OtherBusinessFooter({ identity }: { identity: WorkspaceIdentity }) {
  const href = identity.legal.url || (identity.legal.email ? `mailto:${identity.legal.email}` : "");
  const powered = poweredByLabel(identity);
  if (!href && !powered) return null;
  return (
    <div className="border-t border-[var(--border-2)] bg-white">
      <div className="mx-auto max-w-[920px] px-4 py-12 text-center sm:px-6">
        {powered ? (
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[1.2px] text-[var(--brand-700)]">
            {powered}
          </p>
        ) : null}
        {href ? (
          <>
            <h2 className="mt-3 font-[family-name:var(--font-display)] text-[32px] font-normal leading-[1.15] tracking-[-0.5px] text-[var(--text-1)] sm:text-[40px]">
              Questions about this document?
            </h2>
            <div className="mt-6">
              <a
                href={href}
                target={href.startsWith("mailto:") ? undefined : "_blank"}
                rel="noopener noreferrer"
                className="app-button app-button-primary app-button-md inline-flex"
              >
                Talk to {identity.companyName}
              </a>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
