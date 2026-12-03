"use client";

/**
 * The Docs suite's products — the card row above the document library.
 *
 * Docs is a hub for three products rather than one editor, and they are for different jobs:
 *
 *  · **Blocks** — Foundry's own structured documents. A costing block holds line items and a
 *    currency, a signature block holds signers. That structure is read downstream by Money,
 *    document analytics, e-sign and Projects, which is why proposals and contracts live here and
 *    not in a Word file.
 *  · **Press** — Word-compatible documents (.docx), for anything that is just a document.
 *  · **Grid** — spreadsheets (.xlsx).
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Squares2X2Icon,
  DocumentTextIcon,
  TableCellsIcon,
} from "@heroicons/react/24/outline";
import { createProposal } from "@/lib/api";
import type { DocumentType } from "@/types/proposal";
import type { ComponentType } from "react";

interface Product {
  name: string;
  blurb: string;
  icon: ComponentType<{ className?: string }>;
  /** Shown as a quiet mono tag. Keep it factual — it is what the product is, not a slogan. */
  tag: string;
  /** Blocks filters the library in place; Press and Grid each CREATE a document and open it. */
  href?: string;
  /** Blocks has no editor of its own to open — its door is the New Document wizard, which is
   *  what builds the typed sections. It used to link to `?product=blocks`, a query nothing read,
   *  so clicking the card navigated to the same page and looked broken (§204). */
  opensWizard?: boolean;
  create?: { documentType: DocumentType; title: string; route: string };
  /** The product a new document starts in unless the author picks another (§201). */
  isDefault?: boolean;
}

const PRODUCTS: Product[] = [
  {
    name: "Press",
    blurb: "Word-compatible documents. Open a client's .docx, edit it, send it back.",
    create: { documentType: "PRESS", title: "Untitled document", route: "press" },
    icon: DocumentTextIcon,
    tag: "DOCX",
    isDefault: true,
  },
  {
    name: "Blocks",
    blurb:
      "Proposals, SOWs, SLAs and contracts, built from typed blocks. The only ones that feed Money, e-sign and analytics.",
    opensWizard: true,
    icon: Squares2X2Icon,
    tag: "STRUCTURED",
  },
  {
    name: "Grid",
    blurb: "Spreadsheets — formulas, formatting and charts, round-tripped as .xlsx.",
    create: { documentType: "GRID", title: "Untitled spreadsheet", route: "grid" },
    icon: TableCellsIcon,
    tag: "XLSX",
  },
];

const CARD =
  "group flex h-full w-full flex-col rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4 text-left transition hover:border-[var(--brand-600)] hover:shadow-[var(--shadow-xs)] disabled:opacity-60";

export function DocsProductsStrip({ onOpenWizard }: { onOpenWizard?: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(product: Product) {
    if (!product.create || busy) return;
    setBusy(product.name);
    setError(null);
    try {
      const { proposal } = await createProposal({
        title: product.create.title,
        documentType: product.create.documentType,
      });
      router.push(`/app/docs/${product.create.route}/${proposal.id}`);
    } catch (cause) {
      // Surfaced, not swallowed: a card that silently does nothing reads as broken.
      setError(cause instanceof Error ? cause.message : `Could not create a ${product.name} document.`);
    } finally {
      // ALWAYS, including on success. `busy` disables every card, and the success path used to
      // leave it set — so once you had made one document, the other cards were dead until a full
      // reload. Client navigation keeps this component's state, so "we're leaving anyway" was not
      // true (§204).
      setBusy(null);
    }
  }

  return (
    <div className="border-b border-[var(--border-2)] px-4 py-4 sm:px-6">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PRODUCTS.map((product) => {
          const inner = (
            <>
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <product.icon className="h-4 w-4 text-[var(--text-3)] transition group-hover:text-[var(--brand-700)]" />
                  <span className="text-[14.5px] font-semibold text-[var(--text-1)]">
                    {product.name}
                  </span>
                  {/* Says which product a new document lands in, so the choice is visible rather
                      than only implied by the card order. */}
                  {product.isDefault ? (
                    <span className="rounded-[4px] bg-[var(--surface-brand-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[var(--brand-700)]">
                      Default
                    </span>
                  ) : null}
                </span>
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
                  {busy === product.name ? "CREATING…" : product.tag}
                </span>
              </span>
              <span className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-3)]">
                {product.blurb}
              </span>
            </>
          );

          return (
            <li key={product.name}>
              {product.opensWizard ? (
                <button type="button" onClick={onOpenWizard} className={CARD}>
                  {inner}
                </button>
              ) : product.href ? (
                <Link href={product.href} className={CARD}>
                  {inner}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => void create(product)}
                  disabled={busy !== null}
                  className={CARD}
                >
                  {inner}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--danger-500)]">{error}</p>
      ) : null}
    </div>
  );
}
