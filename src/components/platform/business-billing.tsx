"use client";

/**
 * Platform console → a business → Billing (CLAUDE.md §272): its plan, complimentary or on a
 * free trial, and the trial's end. Its own draft and Save, like Sign-in, sent with the
 * business's updatedAt so a stale draft is refused (409). Stripe's ids are read-only here.
 *
 * Setting the trial end to yesterday makes the business read-only, which is how a lapsed trial
 * is tested (docs/setup/stripe.md §7). Gitwork is never billed, so it gets a sentence, no form.
 */

import { useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { cn } from "@/lib/format";
import type { PlatformWorkspace } from "@/lib/platform-types";
import { usePlatformPlans, useSetPlatformBilling } from "@/hooks/use-platform";

const STATUS_LABEL: Record<string, string> = {
  COMPLIMENTARY: "Complimentary",
  TRIALING: "Free trial",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  CANCELED: "Cancelled",
};

interface Draft {
  planId: string;
  complimentary: boolean;
  /** YYYY-MM-DD, "" for none. */
  trialEnd: string;
}

function dayOf(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

export function BusinessBilling({ workspace }: { workspace: PlatformWorkspace }) {
  const plans = usePlatformPlans();
  const save = useSetPlatformBilling();
  const b = workspace.billing;
  const base: Draft = {
    planId: b?.planId ?? "",
    complimentary: (b?.status ?? "COMPLIMENTARY") === "COMPLIMENTARY",
    trialEnd: dayOf(b?.trialEndsAt ?? null),
  };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const current = draft ?? base;
  const dirty = JSON.stringify(current) !== JSON.stringify(base);

  if (workspace.isHome) {
    return <p className="text-[13px] text-[var(--text-3)]">Gitwork is never billed. Its workspace stays complimentary.</p>;
  }
  if (!b) return null;

  const edit = (patch: Partial<Draft>) => {
    setSaved(false);
    setDraft({ ...current, ...patch });
  };
  const startsTrial = base.complimentary && !current.complimentary;
  const onTrial = !current.complimentary && (b.status === "TRIALING" || startsTrial);

  async function submit() {
    try {
      await save.mutateAsync({
        id: workspace.id,
        update: {
          planId: current.planId || null,
          complimentary: current.complimentary,
          ...(onTrial && current.trialEnd && current.trialEnd !== base.trialEnd ? { trialEndsAt: current.trialEnd } : {}),
          expectedUpdatedAt: workspace.updatedAt,
        },
      });
      setDraft(null);
      setSaved(true);
    } catch {
      // Shown from save.error below.
    }
  }

  const livePlans = (plans.data?.plans ?? []).filter((p) => !p.archivedAt || p.id === b.planId);
  const label = "block text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-4)]";

  return (
    <section aria-labelledby="platform-billing-heading" className="space-y-4">
      <div>
        <h3 id="platform-billing-heading" className="text-sm font-semibold text-[var(--text-1)]">
          Billing
        </h3>
        <p className="mt-0.5 text-[13px] text-[var(--text-3)]">
          {STATUS_LABEL[b.status] ?? b.status}
          {b.access === "read_only" ? " · read-only now" : ""}. A complimentary business is never billed and never sees billing.
        </p>
      </div>

      <label className="flex gap-3 rounded-[6px] border border-[var(--border-1)] px-3 py-2.5">
        <input
          type="checkbox"
          className="app-checkbox mt-0.5 shrink-0"
          checked={current.complimentary}
          onChange={(e) => edit({ complimentary: e.target.checked })}
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-[var(--text-1)]">Complimentary</span>
          <span className="block text-[12px] leading-snug text-[var(--text-3)]">
            Off starts a free trial for the plan&rsquo;s trial length, unless you set the end below.
          </span>
        </span>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className={label}>Plan</span>
          <select className="app-select w-full" value={current.planId} onChange={(e) => edit({ planId: e.target.value })}>
            <option value="">No plan</option>
            {livePlans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.archivedAt ? " (archived)" : ""}
              </option>
            ))}
          </select>
        </label>
        {onTrial ? (
          <div className="space-y-1.5">
            <span className={label}>Trial ends</span>
            <DatePicker aria-label="Trial ends" value={current.trialEnd} onChange={(v: string) => edit({ trialEnd: v })} required />
          </div>
        ) : null}
      </div>
      {current.planId && current.planId !== base.planId ? (
        <p className="text-[12px] text-[var(--text-3)]">Saving gives the business this plan&rsquo;s modules. You can still adjust them under Modules.</p>
      ) : null}

      <dl className="grid gap-3 sm:grid-cols-2">
        {[
          ["Seats billed", b.billingSeats === null ? "—" : String(b.billingSeats)],
          ["Stripe customer", b.stripeCustomerId ?? "—"],
          ["Stripe subscription", b.stripeSubscriptionId ?? "—"],
          ["Payment failed", b.pastDueSince ? new Date(b.pastDueSince).toLocaleDateString("en-GB") : "—"],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0 space-y-1">
            <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">{k}</dt>
            <dd className="truncate font-mono text-[12px] text-[var(--text-2)]" title={v}>
              {v}
            </dd>
          </div>
        ))}
      </dl>

      {save.error ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {save.error instanceof Error ? save.error.message : "Couldn't save billing."}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {saved ? <span className="mr-auto text-[12px] text-[var(--text-3)]">Saved</span> : dirty ? <span className="mr-auto text-[12px] text-[var(--text-3)]">Unsaved changes</span> : null}
        <button type="button" className="app-button app-button-secondary app-button-sm" disabled={!dirty || save.isPending} onClick={() => setDraft(null)}>
          Discard
        </button>
        <button
          type="button"
          className={cn("app-button app-button-primary app-button-sm")}
          disabled={!dirty || save.isPending || (onTrial && !current.trialEnd && !startsTrial)}
          onClick={submit}
        >
          {save.isPending ? "Saving…" : "Save billing"}
        </button>
      </div>
    </section>
  );
}
