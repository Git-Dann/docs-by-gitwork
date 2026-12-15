"use client";

/**
 * A Press example in the Docs demo (`/demo/docs/press/[id]`, §367): the .docx drawn read-only by
 * the same viewer a client gets on the share link (§338), with the engagement panel the owner
 * sees beside it. Both are the real components; the file is a real suite document from
 * `public/demo/press/`, and the tracking figures are fixtures. No auth, no database.
 */

import Link from "next/link";
import { ArrowDownTrayIcon, ArrowLeftIcon } from "@heroicons/react/24/outline";
import { DemoShell } from "@/components/demo/demo-shell";
import { DocumentAnalyticsPanel } from "@/components/proposals/document-analytics-panel";
import { PaymentBadge } from "@/components/proposals/proposal-list";
import { PressShareViewer } from "@/app/docs/[token]/press-viewer";
import { demoPressFileUrl, demoPressPayment, getDemoPressDoc } from "@/lib/demo/demo-press";
import { statusLabel } from "@/lib/format";

const fmt = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });

export function DemoPressView({ id }: { id: string }) {
  const doc = getDemoPressDoc(id);
  if (!doc) {
    return (
      <DemoShell active="Docs" title="Docs" subtitle="Document not found">
        <p className="text-sm text-[var(--text-3)]">
          There is no example with that name.{" "}
          <Link href="/demo/docs" className="font-medium text-[var(--brand-700)] underline">
            Back to the library
          </Link>
        </p>
      </DemoShell>
    );
  }
  const payment = demoPressPayment(doc);

  return (
    <DemoShell active="Docs" title="Docs" subtitle={doc.title}>
      <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/demo/docs" className="app-button app-button-tertiary app-button-sm">
            <ArrowLeftIcon className="h-4 w-4" aria-hidden />
            All documents
          </Link>
          <a href={demoPressFileUrl(doc.id)} download={`${doc.documentNumber}.docx`} className="app-button app-button-secondary app-button-sm">
            <ArrowDownTrayIcon className="h-4 w-4" aria-hidden />
            Download .docx
          </a>
        </div>

        <header className="flex flex-col gap-2">
          <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
            Press · {doc.documentNumber} · {doc.client.name}
          </p>
          <h2 className="text-xl font-semibold text-[var(--text-1)] [overflow-wrap:anywhere]">{doc.title}</h2>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--text-3)]">
            <span className="inline-flex items-center rounded-full bg-[var(--surface-1)] px-2 py-0.5 font-medium text-[var(--text-2)]">
              {statusLabel(doc.status)}
            </span>
            {payment ? <PaymentBadge payment={payment} /> : null}
            <span>{doc.share ? `Shared ${fmt(doc.share.sharedAt)}` : "Not shared yet"}</span>
          </div>
          <p className="max-w-3xl text-sm text-[var(--text-3)]">
            Read only, exactly as the client sees it on the share link. Engagement shows every page they read and every
            link they click.
          </p>
        </header>

        {/* Side by side only where the column still fits an A4 page at full size; below that the
            panel follows the document. The viewer sizes itself to the window on the share page;
            here it is held to a frame that leaves the page around it scrollable on a phone. */}
        <div className="grid min-w-0 gap-5 2xl:grid-cols-[minmax(0,1fr)_360px] 2xl:items-start">
          <section
            aria-label={`${doc.title}, read only`}
            className="widget-card h-[72dvh] min-h-[420px] min-w-0 [&_.press-share-viewer]:!h-full"
          >
            <PressShareViewer token={doc.id} />
          </section>
          <DocumentAnalyticsPanel documentId={doc.id} />
        </div>
      </div>
    </DemoShell>
  );
}
