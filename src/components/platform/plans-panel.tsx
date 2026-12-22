"use client";

/**
 * Platform → Plans (CLAUDE.md §272, docs/setup/stripe.md §6): the plans businesses can be on.
 * Each names a Stripe price, Per seat or Flat, a seat limit, the modules it includes and its
 * trial length; one is the default for sign-ups. Plans are archived, never deleted. The rules
 * are planPlanInput's (src/lib/billing-rules.ts), checked here before saving and again on the server.
 */

import { useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { DEFAULT_BUSINESS_MODULES, WORKSPACE_MODULES, WORKSPACE_MODULE_IDS } from "@/lib/workspace-modules";
import { DEFAULT_TRIAL_DAYS, PLAN_CURRENCIES, planPlanInput } from "@/lib/billing-rules";
import { formatMinor, minorToDecimal, parseMajor } from "@/lib/payments-rules";
import type { PlatformPlan } from "@/lib/platform-types";
import { usePlatformPlans, useSavePlatformPlan, type PlanDraft } from "@/hooks/use-platform";

const EMPTY: PlanDraft = {
  name: "",
  priceModel: "PER_SEAT",
  stripePriceId: "",
  seatLimit: null,
  modules: [...DEFAULT_BUSINESS_MODULES],
  trialDays: DEFAULT_TRIAL_DAYS,
  isDefault: false,
  priceMonthly: null,
  currency: "gbp",
  public: false,
  description: null,
  features: [],
  displayPrice: null,
  requiresCard: true,
  sortOrder: 0,
  highlight: false,
};

/** The draft's problem in the server's own words, or null. */
function draftProblem(d: PlanDraft): string | null {
  try {
    planPlanInput(d, WORKSPACE_MODULE_IDS);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Check the plan.";
  }
}

function PlanDialog({ plan, onClose }: { plan: PlatformPlan | "new"; onClose: () => void }) {
  const save = useSavePlatformPlan();
  const [draft, setDraft] = useState<PlanDraft>(
    plan === "new"
      ? EMPTY
      : {
          name: plan.name,
          priceModel: plan.priceModel,
          stripePriceId: plan.stripePriceId ?? "",
          seatLimit: plan.seatLimit,
          modules: plan.modules,
          trialDays: plan.trialDays,
          isDefault: plan.isDefault,
          priceMonthly: plan.priceMonthly,
          currency: plan.currency,
          public: plan.public,
          description: plan.description,
          features: plan.features,
          displayPrice: plan.displayPrice,
          requiresCard: plan.requiresCard,
          sortOrder: plan.sortOrder,
          highlight: plan.highlight,
        },
  );
  // One feature a line, as typed; trimmed and emptied lines dropped when it's read.
  const [featuresText, setFeaturesText] = useState(plan === "new" ? "" : plan.features.join("\n"));
  // The price as typed ("15" or "15.00"); stored in pence. Blank is no price.
  const [priceText, setPriceText] = useState(
    plan !== "new" && plan.priceMonthly != null ? minorToDecimal(plan.priceMonthly, plan.currency) : "",
  );
  const priceProblem = priceText.trim() && parseMajor(priceText, draft.currency) === null ? "Type the monthly price as an amount, like 15 or 15.00." : null;
  const problem = priceProblem ?? draftProblem(draft);
  const field = "app-input w-full text-base sm:text-sm";
  const label = "block text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-4)]";
  const set = (patch: Partial<PlanDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem) return;
    try {
      await save.mutateAsync(
        plan === "new"
          ? { draft: { ...draft, stripePriceId: draft.stripePriceId || null } }
          : { id: plan.id, draft: { ...draft, stripePriceId: draft.stripePriceId || null }, expectedUpdatedAt: plan.updatedAt },
      );
      onClose();
    } catch {
      // Shown from save.error below.
    }
  }

  async function setArchived(archived: boolean) {
    if (plan === "new") return;
    try {
      await save.mutateAsync({ id: plan.id, draft: { archived }, expectedUpdatedAt: plan.updatedAt });
      onClose();
    } catch {
      // Shown below.
    }
  }

  return (
    <Modal open onClose={onClose} title={plan === "new" ? "New plan" : "Edit plan"} panelClassName="w-full max-w-lg">
      <form onSubmit={submit} className="space-y-4 p-5">
        <label className="block space-y-1.5">
          <span className={label}>Name</span>
          <input className={field} value={draft.name} onChange={(e) => set({ name: e.target.value })} required maxLength={60} placeholder="Team" />
        </label>
        <fieldset className="space-y-1.5">
          <legend className={label}>Charged</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Charged">
            {(
              [
                { value: "PER_SEAT", label: "Per seat" },
                { value: "FLAT", label: "Flat" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={draft.priceModel === opt.value}
                onClick={() => set({ priceModel: opt.value })}
                className={cn("app-button app-button-sm", draft.priceModel === opt.value ? "app-button-primary" : "app-button-secondary")}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="block space-y-1.5">
          <span className={label}>Stripe price ID</span>
          <input
            className={cn(field, "font-mono")}
            value={draft.stripePriceId ?? ""}
            onChange={(e) => set({ stripePriceId: e.target.value.trim() })}
            placeholder="price_…"
            autoComplete="off"
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
          <label className="block space-y-1.5">
            <span className={label}>Monthly price {draft.priceModel === "PER_SEAT" ? "per seat" : ""}</span>
            <input
              className={field}
              inputMode="decimal"
              value={priceText}
              placeholder="Not set"
              onChange={(e) => {
                setPriceText(e.target.value);
                const minor = parseMajor(e.target.value, draft.currency);
                set({ priceMonthly: e.target.value.trim() ? minor : null });
              }}
            />
            <span className="block text-[12px] leading-snug text-[var(--text-3)]">
              For Platform &rarr; Payments&rsquo; monthly revenue. Stripe&rsquo;s price is what actually bills.
            </span>
          </label>
          <label className="block space-y-1.5">
            <span className={label}>Currency</span>
            <select
              className="app-select w-full"
              value={draft.currency}
              onChange={(e) => {
                set({ currency: e.target.value, priceMonthly: priceText.trim() ? parseMajor(priceText, e.target.value) : null });
              }}
            >
              {PLAN_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className={label}>Seat limit</span>
            <input
              className={field}
              type="number"
              min={1}
              inputMode="numeric"
              value={draft.seatLimit ?? ""}
              placeholder="No limit"
              onChange={(e) => set({ seatLimit: e.target.value === "" ? null : Number(e.target.value) })}
            />
          </label>
          <label className="block space-y-1.5">
            <span className={label}>Trial (days)</span>
            <input
              className={field}
              type="number"
              min={0}
              max={90}
              inputMode="numeric"
              value={draft.trialDays}
              onChange={(e) => set({ trialDays: e.target.value === "" ? 0 : Number(e.target.value) })}
            />
          </label>
        </div>
        <fieldset className="space-y-1.5">
          <legend className={label}>Modules</legend>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {WORKSPACE_MODULES.map((m) => (
              <li key={m.id}>
                <label className="flex items-center gap-2 text-sm text-[var(--text-2)]">
                  <input
                    type="checkbox"
                    className="app-checkbox shrink-0"
                    checked={draft.modules.includes(m.id)}
                    onChange={() =>
                      set({ modules: draft.modules.includes(m.id) ? draft.modules.filter((x) => x !== m.id) : [...draft.modules, m.id] })
                    }
                  />
                  <span className="min-w-0 truncate">{m.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <fieldset className="space-y-3 border-t border-[var(--border-3)] pt-4">
          <legend className={label}>On the pricing page</legend>
          <label className="flex items-start gap-2 text-sm text-[var(--text-2)]">
            <input type="checkbox" className="app-checkbox mt-0.5 shrink-0" checked={draft.public} onChange={(e) => set({ public: e.target.checked })} />
            <span>Show on /pricing and in Settings &rarr; Billing</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-[var(--text-2)]">
            <input
              type="checkbox"
              className="app-checkbox mt-0.5 shrink-0"
              checked={draft.requiresCard}
              onChange={(e) => set({ requiresCard: e.target.checked })}
            />
            <span>Ask for a card at sign-up (Stripe Checkout). Off: a free trial with no card</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-[var(--text-2)]">
            <input type="checkbox" className="app-checkbox mt-0.5 shrink-0" checked={draft.highlight} onChange={(e) => set({ highlight: e.target.checked })} />
            <span>Mark as recommended</span>
          </label>
          <label className="block space-y-1.5">
            <span className={label}>Description</span>
            <input
              className={field}
              value={draft.description ?? ""}
              maxLength={300}
              placeholder="For small teams getting started"
              onChange={(e) => set({ description: e.target.value || null })}
            />
          </label>
          <label className="block space-y-1.5">
            <span className={label}>Features (one a line)</span>
            <textarea
              className={cn(field, "min-h-[96px]")}
              value={featuresText}
              onChange={(e) => {
                setFeaturesText(e.target.value);
                set({ features: e.target.value.split("\n").map((l) => l.trim()).filter(Boolean) });
              }}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
            <label className="block space-y-1.5">
              <span className={label}>Price as shown</span>
              <input
                className={field}
                value={draft.displayPrice ?? ""}
                maxLength={60}
                placeholder="From the monthly price"
                onChange={(e) => set({ displayPrice: e.target.value || null })}
              />
            </label>
            <label className="block space-y-1.5">
              <span className={label}>Order</span>
              <input
                className={field}
                type="number"
                inputMode="numeric"
                value={draft.sortOrder}
                onChange={(e) => set({ sortOrder: e.target.value === "" ? 0 : Number(e.target.value) })}
              />
            </label>
          </div>
        </fieldset>
        <label className="flex items-start gap-2 text-sm text-[var(--text-2)]">
          <input type="checkbox" className="app-checkbox mt-0.5 shrink-0" checked={draft.isDefault} onChange={(e) => set({ isDefault: e.target.checked })} />
          <span>Default for sign-ups (a new sign-up starts its trial on this plan)</span>
        </label>
        {problem && (draft.name || priceProblem) ? <p className="text-[13px] text-[var(--danger-500)]">{problem}</p> : null}
        {save.error ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            {save.error instanceof Error ? save.error.message : "Couldn't save the plan."}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {plan !== "new" ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mr-auto"
              disabled={save.isPending}
              onClick={() => setArchived(!plan.archivedAt)}
            >
              {plan.archivedAt ? "Restore" : "Archive"}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={Boolean(problem) || save.isPending}>
            {save.isPending ? "Saving…" : plan === "new" ? "Create plan" : "Save plan"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PlansPanelBody() {
  const plans = usePlatformPlans();
  const [editing, setEditing] = useState<PlatformPlan | "new" | null>(null);
  const data = plans.data;

  return (
    <div className="space-y-4">
      {editing ? <PlanDialog plan={editing} onClose={() => setEditing(null)} /> : null}
      {data && !data.billingConfigured ? (
        <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
          Billing isn&rsquo;t set up yet: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET aren&rsquo;t both set. Trials are still
          tracked, but nobody is asked to pay or made read-only, and the sign-up page stays hidden.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="app-button app-button-primary app-button-sm sm:ml-auto" onClick={() => setEditing("new")}>
          New plan
        </button>
      </div>
      {plans.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading plans…</p>
      ) : plans.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">Could not load plans.</p>
      ) : !data?.plans.length ? (
        <p className="text-sm text-[var(--text-3)]">No plans yet. Make one for each Stripe price you sell.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-3)]" aria-label="Plans">
          {data.plans.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setEditing(p)} className={cn("flex w-full flex-col gap-1 py-3 text-left", p.archivedAt && "opacity-60")}>
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate font-medium text-[var(--text-1)]">{p.name}</span>
                  {p.isDefault ? (
                    <span className="rounded-[4px] border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                      Default
                    </span>
                  ) : null}
                  {p.archivedAt ? (
                    <span className="rounded-[4px] border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      Archived
                    </span>
                  ) : null}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-4)]">
                  {p.priceModel === "PER_SEAT" ? "Per seat" : "Flat"}
                  {p.priceMonthly != null ? ` ${formatMinor(p.priceMonthly, p.currency)} a month` : ""} · {p.stripePriceId ?? "no price"} · {p.modules.length} modules ·{" "}
                  {p.trialDays}-day trial{p.seatLimit ? ` · up to ${p.seatLimit} seats` : ""}{p.public ? (p.requiresCard ? " · on /pricing, card first" : " · on /pricing, no card") : ""} · {p.workspaces} business
                  {p.workspaces === 1 ? "" : "es"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
