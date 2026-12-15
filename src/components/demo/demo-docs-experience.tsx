"use client";

/**
 * Standalone Foundry Docs demo (`/demo/docs`). Renders the real `ProposalList`, seeded (via the
 * DemoShell interceptor) with the developer-visible doc types (Handovers, Reports, Briefs, Notes)
 * and, since §367, the Press examples: a proposal, a quote, three invoices and a contract, each
 * a real suite document that opens read-only with its share tracking. No auth, no database.
 *
 * The demo's viewer is a developer, who has no New button. The New Document gallery is opened
 * from here as an Admin sees it, business suite included; creating is refused by the demo
 * interceptor, which says why, because the real gallery opens the new document in the app.
 */

import { useState } from "react";
import { PlusIcon } from "@heroicons/react/24/outline";
import { ProposalList } from "@/components/proposals/proposal-list";
import { NewDocumentGallery } from "@/components/docs-suite/business-suite-gallery";
import { DemoShell } from "@/components/demo/demo-shell";

export function DemoDocsExperience() {
  const [galleryOpen, setGalleryOpen] = useState(false);
  return (
    <DemoShell
      active="Docs"
      title="Docs"
      subtitle="Handovers, reports and briefs, plus quotes, invoices, proposals and contracts written in Press."
    >
      <div className="mb-5 flex flex-col gap-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 text-sm text-[var(--text-3)]">
          The Press cards are real documents from the business suite. Open one to read it as the client does, with every
          page read and link clicked counted beside it.
        </p>
        <button
          type="button"
          onClick={() => setGalleryOpen(true)}
          className="app-button app-button-secondary app-button-sm shrink-0 self-start sm:self-auto"
        >
          <PlusIcon className="h-4 w-4" aria-hidden />
          New document
        </button>
      </div>
      <ProposalList />
      <NewDocumentGallery open={galleryOpen} onClose={() => setGalleryOpen(false)} canUseSuite />
    </DemoShell>
  );
}
