"use client";

/** Pieces Platform → Payments shares between its page and the per-business billing tab (CLAUDE.md §421). */

import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/format";
import { INVOICE_STATUS_LABEL, PAYMENT_STATUS_LABEL, formatMinor } from "@/lib/payments-rules";

export const STRIPE_SETUP_URL = "https://github.com/Git-Dann/docs-by-gitwork/blob/main/docs/setup/stripe.md";

export const BILLING_STATUS_LABEL: Record<string, string> = {
  COMPLIMENTARY: "Complimentary",
  TRIALING: "Free trial",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  CANCELED: "Cancelled",
  LICENSED: "Licensed",
};

type Tone = "blue" | "green" | "amber" | "red" | "neutral";

const TONES: Record<Tone, string> = {
  blue: "border-blue-200 bg-blue-50 text-blue-700",
  green: "border-emerald-200 bg-emerald-50 text-emerald-700",
  amber: "border-amber-200 bg-amber-50 text-amber-700",
  red: "border-red-200 bg-red-50 text-red-700",
  neutral: "border-slate-300 bg-slate-100 text-slate-600",
};

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide", TONES[tone])}>
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  paid: "green",
  succeeded: "green",
  ACTIVE: "green",
  open: "blue",
  draft: "neutral",
  pending: "neutral",
  TRIALING: "blue",
  LICENSED: "green",
  COMPLIMENTARY: "neutral",
  void: "neutral",
  CANCELED: "neutral",
  refunded: "amber",
  partially_refunded: "amber",
  uncollectible: "red",
  failed: "red",
  disputed: "red",
  PAST_DUE: "red",
};

export function statusLabel(status: string): string {
  return INVOICE_STATUS_LABEL[status] ?? PAYMENT_STATUS_LABEL[status] ?? BILLING_STATUS_LABEL[status] ?? status.replace(/_/g, " ");
}

export function StatusPill({ status }: { status: string }) {
  return <Pill tone={STATUS_TONE[status] ?? "neutral"}>{statusLabel(status)}</Pill>;
}

export function Money({ amount, currency, className }: { amount: number | null | undefined; currency: string; className?: string }) {
  if (amount === null || amount === undefined) return <span className={cn("text-[var(--text-4)]", className)}>&mdash;</span>;
  return <span className={cn("font-mono tabular-nums", className)}>{formatMinor(amount, currency)}</span>;
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** A fresh id per dialog, sent with the action so a double submit is one Stripe write (idempotency key). */
export function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().replace(/-/g, "");
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** The note shown wherever Stripe isn't connected. */
export function StripeNotConnected({ compact = false }: { compact?: boolean }) {
  return (
    <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-snug text-amber-800">
      Stripe isn&rsquo;t connected yet. {compact ? "Actions that move money are off until it is." : "Payments will appear here as soon as it is."}{" "}
      <a href={STRIPE_SETUP_URL} target="_blank" rel="noreferrer" className="font-medium underline">
        How to connect it
      </a>
    </p>
  );
}

/**
 * A confirm dialog for one action: what it will do in words (`effect`, with the amount), any
 * fields it needs (`children`), and a button. The error from the server shows inside it.
 */
export function ConfirmAction({
  title,
  effect,
  confirmLabel,
  danger = false,
  disabled = false,
  pending,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  effect: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  disabled?: boolean;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Modal open onClose={onClose} title={title} panelClassName="w-full max-w-md">
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled && !pending) onConfirm();
        }}
      >
        {children}
        <div className="rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-1)] px-3 py-2.5 text-[13px] leading-snug text-[var(--text-2)]">{effect}</div>
        {error ? (
          <p role="alert" className="text-[13px] text-[var(--danger-500)]">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="app-button app-button-secondary app-button-sm" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={cn("app-button app-button-sm", danger ? "app-button-danger" : "app-button-primary")}
            disabled={disabled || pending}
          >
            {pending ? "Working…" : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Field label in the house style. */
export const FIELD_LABEL = "block text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-4)]";

