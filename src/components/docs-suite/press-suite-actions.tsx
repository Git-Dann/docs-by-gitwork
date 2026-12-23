"use client";

/**
 * The business suite's next steps in the Press toolbar (§340, §342). Admins and Super Admins only;
 * the routes check again.
 *
 *  · On a suite quote: "Invoice this quote".
 *  · On a suite invoice: a paid / not paid switch, and a "Next step" menu with the next invoice, a
 *    payment reminder, a receipt and a credit note, each written against this invoice. A credit
 *    note on an invoice with priced lines asks which lines it credits first (§370).
 *
 * Every follow-up writes a new document for the same client and opens it.
 */

import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { CheckCircleIcon, ChevronDownIcon, DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import { CheckCircleIcon as CheckCircleSolid } from "@heroicons/react/24/solid";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { CreditNoteDialog } from "@/components/docs-suite/credit-note-dialog";
import { cn } from "@/lib/format";
import {
  FOLLOW_UP,
  FOLLOW_UP_LABEL,
  followUpsFor,
  paymentState,
  type InvoicePayment,
  type SuiteFollowUp,
  type SuiteMoney,
} from "@/lib/press-billing";

const BTN = "app-button app-button-secondary app-button-sm";

export function PressSuiteActions({
  documentId,
  pressSuite,
  payment: initialPayment,
  money,
  label,
}: {
  documentId: string;
  pressSuite: unknown;
  /** Set for a suite invoice. */
  payment?: InvoicePayment | null;
  /** The document's priced lines, when it has them: a credit note starts from them (§370). */
  money?: SuiteMoney | null;
  /** How the document is named in the credit note dialog ("invoice INV-2026-007"). */
  label?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [payment, setPayment] = useState(initialPayment ?? null);
  const [crediting, setCrediting] = useState(false);
  const actions = followUpsFor(pressSuite);
  if (!actions.length && !payment) return null;

  async function run(kind: SuiteFollowUp, items?: SuiteMoney["items"]) {
    if (busy) return;
    // A credit note against priced lines asks which of them it credits first.
    if (kind === "credit-from-invoice" && !items && money?.items.length) {
      setError(null);
      setCrediting(true);
      return;
    }
    setBusy(kind);
    setError(null);
    try {
      const r = await fetch(`/api/documents/${documentId}/suite-follow-up`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(items ? { kind, items } : { kind }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.proposal?.id) throw new Error(j?.error ?? "Could not write it.");
      router.push(`/app/docs/press/${j.proposal.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not write it.");
      setBusy(null);
    }
  }

  async function togglePaid() {
    if (busy || !payment) return;
    setBusy("paid");
    setError(null);
    try {
      const r = await fetch(`/api/documents/${documentId}/suite-payment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paid: !payment.paidAt }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.payment) throw new Error(j?.error ?? "Could not change it.");
      setPayment(j.payment);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change it.");
    } finally {
      setBusy(null);
    }
  }

  const state = payment ? paymentState(payment) : null;
  // A quote has one next step, so it is a button; an invoice has four, so they share a menu.
  const single = actions.length === 1 ? actions[0] : null;

  return (
    <>
      {payment ? (
        <button
          type="button"
          className={cn(BTN, state === "overdue" && "text-[var(--danger-700)]")}
          aria-pressed={Boolean(payment.paidAt)}
          title={payment.paidAt ? "Paid. Click to mark it not paid." : "Mark this invoice paid"}
          disabled={busy !== null}
          onClick={() => void togglePaid()}
        >
          {payment.paidAt ? (
            <CheckCircleSolid className="h-4 w-4 text-[var(--success-text)]" aria-hidden />
          ) : (
            <CheckCircleIcon className="h-4 w-4" aria-hidden />
          )}
          {payment.paidAt ? "Paid" : state === "overdue" ? "Overdue: mark paid" : "Mark paid"}
        </button>
      ) : null}

      {single ? (
        <button type="button" title={FOLLOW_UP[single].hint} className={BTN} disabled={busy !== null} onClick={() => void run(single)}>
          <DocumentDuplicateIcon className="h-4 w-4" aria-hidden />
          {busy === single ? "Writing…" : FOLLOW_UP_LABEL[single]}
        </button>
      ) : actions.length ? (
        <Menu>
          <MenuButton className={BTN} disabled={busy !== null}>
            <DocumentDuplicateIcon className="h-4 w-4" aria-hidden />
            {busy && busy !== "paid" ? "Writing…" : "Next step"}
            <ChevronDownIcon className="h-3.5 w-3.5" aria-hidden />
          </MenuButton>
          <MenuItems anchor="bottom end" className={cn(menuPanel, "w-72")}>
            {actions.map((kind) => (
              <MenuItem key={kind}>
                <button type="button" className={cn(menuItem, "flex-col items-start gap-0.5")} onClick={() => void run(kind)}>
                  <span className="font-medium text-[var(--text-1)]">{FOLLOW_UP_LABEL[kind]}</span>
                  <span className="text-[12px] leading-snug text-[var(--text-3)]">{FOLLOW_UP[kind].hint}</span>
                </button>
              </MenuItem>
            ))}
          </MenuItems>
        </Menu>
      ) : null}

      {error && !crediting ? (
        <span role="alert" className="text-[12px] text-[var(--danger-500)]">
          {error}
        </span>
      ) : null}

      {crediting && money ? (
        <CreditNoteDialog
          open
          lines={money.items}
          vatRate={money.vatRate}
          invoiceLabel={label ?? "this invoice"}
          busy={busy !== null}
          error={error}
          onClose={() => {
            if (busy) return;
            setCrediting(false);
            setError(null);
          }}
          onWrite={(items) => void run("credit-from-invoice", items)}
        />
      ) : null}
    </>
  );
}
