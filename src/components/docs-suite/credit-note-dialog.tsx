"use client";

/**
 * What a credit note credits (§370). Opens from "Next step → Credit note" on a suite invoice with
 * priced lines: every line starts ticked at its full amount, and the person unticks or lowers what
 * isn't being credited. The lines chosen are written into the credit note and kept on it, so
 * Money's Billing takes exactly them off the invoice.
 */

import { useState } from "react";
import { Modal } from "@/components/ui/modal";
import { suiteTotals, type SuiteItem } from "@/lib/press-billing";

const gbp = (n: number) => `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Row = SuiteItem & { on: boolean };

export function CreditNoteDialog({
  open,
  lines,
  vatRate,
  invoiceLabel,
  busy,
  error,
  onClose,
  onWrite,
}: {
  open: boolean;
  lines: SuiteItem[];
  vatRate: number;
  invoiceLabel: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onWrite: (items: SuiteItem[]) => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => lines.map((l) => ({ ...l, on: true })));
  const chosen = rows.filter((r) => r.on && r.quantity > 0).map(({ description, quantity, unitPrice }) => ({ description, quantity, unitPrice }));
  const totals = suiteTotals(chosen, vatRate);
  const set = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Modal open={open} onClose={onClose} title="Credit note" panelClassName="w-full max-w-2xl">
      <div className="flex max-h-[calc(100dvh-7rem)] flex-col sm:max-h-[80vh]">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
            What is credited from {invoiceLabel}. Untick a line that isn&rsquo;t, or lower its quantity or price. Money takes
            these lines off the invoice, so to change them later, write a new credit note.
          </p>
          <div className="mt-4 hidden grid-cols-[1.5rem_minmax(0,1fr)_5rem_7.5rem] gap-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)] sm:grid">
            <span />
            <span>Line</span>
            <span className="text-right">Qty</span>
            <span className="text-right">Unit price (£)</span>
          </div>
          <ul className="mt-3 flex flex-col gap-2.5 sm:mt-0 sm:gap-2">
            {rows.map((r, i) => (
              <li key={i} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[1.5rem_minmax(0,1fr)_5rem_7.5rem]">
                <input
                  type="checkbox"
                  aria-label={`Credit ${r.description}`}
                  className="h-4 w-4 accent-[var(--brand-600)]"
                  checked={r.on}
                  onChange={(e) => set(i, { on: e.target.checked })}
                />
                <span className="min-w-0 break-words text-[13px] text-[var(--text-1)]">{r.description}</span>
                <label className="col-start-2 flex flex-col gap-1 sm:col-start-auto sm:contents">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)] sm:hidden">Qty</span>
                  <input
                    aria-label={`${r.description}: quantity credited`}
                    className="app-input h-9 text-right text-[16px] sm:text-[13px]"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    disabled={!r.on}
                    value={r.quantity}
                    onChange={(e) => set(i, { quantity: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </label>
                <label className="col-start-2 flex flex-col gap-1 sm:col-start-auto sm:contents">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)] sm:hidden">
                    Unit price (£)
                  </span>
                  <input
                    aria-label={`${r.description}: unit price credited`}
                    className="app-input h-9 text-right text-[16px] sm:text-[13px]"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    disabled={!r.on}
                    value={r.unitPrice}
                    onChange={(e) => set(i, { unitPrice: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </label>
              </li>
            ))}
          </ul>
          <dl className="ml-auto mt-5 grid max-w-[16rem] grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-[var(--border-3)] pt-4 text-[13px]">
            <dt className="text-[var(--text-3)]">Subtotal</dt>
            <dd className="text-right tabular-nums text-[var(--text-1)]">{gbp(totals.subtotal)}</dd>
            <dt className="text-[var(--text-3)]">VAT at {vatRate}%</dt>
            <dd className="text-right tabular-nums text-[var(--text-1)]">{gbp(totals.vat)}</dd>
            <dt className="font-semibold text-[var(--text-1)]">Total credited</dt>
            <dd className="text-right font-semibold tabular-nums text-[var(--text-1)]">{gbp(totals.total)}</dd>
          </dl>
          {error ? (
            <p role="alert" className="mt-3 text-[12.5px] text-[var(--danger-500)]">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-2)] px-5 py-3 sm:flex-row sm:justify-end">
          <button type="button" className="app-button app-button-secondary app-button-md" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="app-button app-button-primary app-button-md"
            disabled={busy || chosen.length === 0 || !(totals.total > 0)}
            onClick={() => onWrite(chosen)}
          >
            {busy ? "Writing…" : "Write the credit note"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
