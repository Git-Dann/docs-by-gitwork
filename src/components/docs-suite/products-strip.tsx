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
import {
  Squares2X2Icon,
  DocumentTextIcon,
  TableCellsIcon,
} from "@heroicons/react/24/outline";
import type { ComponentType } from "react";

interface Product {
  name: string;
  blurb: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  /** Shown as a quiet mono tag. Keep it factual — it is what the product is, not a slogan. */
  tag: string;
}

const PRODUCTS: Product[] = [
  {
    name: "Blocks",
    blurb:
      "Proposals, SOWs, SLAs and contracts, built from typed blocks. The only ones that feed Money, e-sign and analytics.",
    href: "/app/docs?product=blocks",
    icon: Squares2X2Icon,
    tag: "STRUCTURED",
  },
  {
    name: "Press",
    blurb: "Word-compatible documents. Open a client's .docx, edit it, send it back.",
    href: "/app/docs/press",
    icon: DocumentTextIcon,
    tag: "DOCX",
  },
  {
    name: "Grid",
    blurb: "Spreadsheets — formulas, formatting and charts, round-tripped as .xlsx.",
    href: "/app/docs/grid",
    icon: TableCellsIcon,
    tag: "XLSX",
  },
];

export function DocsProductsStrip() {
  return (
    <div className="border-b border-[var(--border-2)] px-4 py-4 sm:px-6">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PRODUCTS.map((product) => (
          <li key={product.name}>
            <Link
              href={product.href}
              className="group flex h-full flex-col rounded-[10px] border border-[var(--border-2)] bg-white p-4 transition hover:border-[var(--brand-600)] hover:shadow-[var(--shadow-xs)]"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <product.icon className="h-4 w-4 text-[var(--text-3)] transition group-hover:text-[var(--brand-700)]" />
                  <span className="text-[14.5px] font-semibold text-[var(--text-1)]">
                    {product.name}
                  </span>
                </span>
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
                  {product.tag}
                </span>
              </span>
              <span className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-3)]">
                {product.blurb}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
