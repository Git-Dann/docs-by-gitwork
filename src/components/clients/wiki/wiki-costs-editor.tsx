"use client";

/**
 * The running-cost editor — staff only, reached from the section's Edit button.
 *
 * Two columns: the lines on the left, the selected line on the right. DESIGN.md names
 * this exact shape for a pick-one-of-a-list-and-inspect popup, so it is that shape
 * rather than a new one.
 *
 * ⚠️ Fixed height (`app-dialog-fixed`), because the right pane's field set changes with
 * the line's type — a self-sizing panel would resize under the cursor every time the
 * type dropdown moved. The body is the only scroller; header and footer are `shrink-0`,
 * so the Save control is always reachable (§46).
 */

import { useMemo, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import {
  useCreateWikiCostItem,
  useDeleteWikiCostItem,
  useUpdateWikiCostItem,
  useUpdateWikiCostSettings,
} from "@/hooks/use-wiki";
import type { WikiCostItemInput } from "@/lib/api";
import {
  buildCostReadout,
  committedItems,
  formatCostMoney,
  optionItems,
} from "@/lib/wiki-costs";
import type { CostItem, CostItemKind, CostModel } from "@/types/wiki-costs";

const KINDS: { value: CostItemKind; label: string; hint: string }[] = [
  { value: "FLAT", label: "Fixed fee", hint: "The same every month however many users there are." },
  { value: "PER_USER", label: "Per user", hint: "A price per seat, multiplied by the user count." },
  {
    value: "METERED",
    label: "Usage",
    hint: "Billed by consumption. Needs a per-user figure, or it cannot be projected at all.",
  },
  {
    value: "STEPPED",
    label: "Plan bands",
    hint: "A ladder of plans — the price steps up as the user count crosses each band.",
  },
];

/** The numeric fields of a line, held as the text typed while the line is being edited. */
type NumField = "amountMonthly" | "amountAnnual" | "unitPrice" | "includedUnits" | "unitsPerUser";
const NUM_FIELDS: { key: NumField; label: string }[] = [
  { key: "amountMonthly", label: "Monthly price" },
  { key: "amountAnnual", label: "Annual price" },
  { key: "unitPrice", label: "Price per unit" },
  { key: "includedUnits", label: "Units included" },
  { key: "unitsPerUser", label: "Units per user" },
];

/**
 * The form's state. §430: numbers are kept as the RAW STRING typed, and parsed only on
 * save. Round-tripping each keystroke through Number() ate the "." of "49.", turned
 * "1,200" and "£20" into blanks, and refilled a cleared band price with 0.
 */
type Draft = Omit<WikiCostItemInput, NumField | "tiers"> & { [K in NumField]: string } & {
  tiers: { upToUsers: string; amountMonthly: string; label: string }[];
};

/**
 * What the right pane is showing. `line` with a null id is "a new line"; settings is its
 * own pane rather than a block at the foot of the rail, because settings are not a cost
 * line and should not queue behind them once a model has more than a handful.
 */
type Pane = { kind: "line"; id: string | null } | { kind: "settings" };

function draftFrom(item: CostItem | null): Draft {
  if (!item) {
    return {
      name: "",
      vendor: "",
      kind: "FLAT",
      amountMonthly: "",
      amountAnnual: "",
      unitLabel: "",
      includedUnits: "",
      unitPrice: "",
      unitsPerUser: "",
      notes: "",
      included: true,
      tiers: [],
    };
  }
  return {
    name: item.name,
    vendor: item.vendor ?? "",
    kind: item.kind,
    amountMonthly: str(item.amountMonthly),
    amountAnnual: str(item.amountAnnual),
    unitLabel: item.unitLabel ?? "",
    includedUnits: str(item.includedUnits),
    unitPrice: str(item.unitPrice),
    unitsPerUser: str(item.unitsPerUser),
    notes: item.notes ?? "",
    included: item.included,
    tiers: item.tiers.map((t) => ({
      upToUsers: str(t.upToUsers),
      amountMonthly: str(t.amountMonthly),
      label: t.label ?? "",
    })),
  };
}

/**
 * Parses a typed amount. `""` → null, so an emptied field clears the value rather than
 * storing 0. §430: tolerates thousands commas, spaces and a leading currency symbol
 * ("£1,200.50" → 1200.5), and reports anything else as invalid instead of quietly
 * turning it into a blank.
 */
export function parseAmount(raw: string): { ok: true; value: number | null } | { ok: false } {
  const cleaned = raw.trim().replace(/^[£$€¥]\s*/, "").replace(/[,\s]/g, "");
  if (cleaned === "") return { ok: true, value: null };
  // Number() alone would accept "0x10", "1e3" and "Infinity"; only plain decimals pass.
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return { ok: false };
  const n = Number(cleaned);
  return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
}

/**
 * The form → the saved payload, in the same shape as before §430. Returns the first
 * field that does not parse, so the save is refused with a reason rather than storing
 * a null nobody typed.
 */
export function draftToInput(
  draft: Draft,
): { ok: true; input: WikiCostItemInput } | { ok: false; error: string } {
  const nums = {} as Record<NumField, number | null>;
  for (const { key, label } of NUM_FIELDS) {
    const parsed = parseAmount(draft[key]);
    if (!parsed.ok) return { ok: false, error: `${label} isn't a number: "${draft[key]}"` };
    nums[key] = parsed.value;
  }
  const tiers: NonNullable<WikiCostItemInput["tiers"]> = [];
  for (const [i, t] of draft.tiers.entries()) {
    const upTo = parseAmount(t.upToUsers);
    if (!upTo.ok) return { ok: false, error: `Band ${i + 1}: "Up to" isn't a number` };
    const amount = parseAmount(t.amountMonthly);
    if (!amount.ok) return { ok: false, error: `Band ${i + 1}: the price isn't a number` };
    if (amount.value == null) {
      return { ok: false, error: `Band ${i + 1} needs a monthly price (0 if it's free)` };
    }
    tiers.push({ upToUsers: upTo.value, amountMonthly: amount.value, label: t.label });
  }
  return { ok: true, input: { ...draft, ...nums, tiers } };
}

const str = (n: number | null | undefined) => (n == null ? "" : String(n));

export function WikiCostsEditor({
  slug,
  model,
  onClose,
}: {
  slug: string;
  model: CostModel;
  onClose: () => void;
}) {
  const toast = useToast();
  const createItem = useCreateWikiCostItem(slug);
  const updateItem = useUpdateWikiCostItem(slug);
  const deleteItem = useDeleteWikiCostItem(slug);
  const saveSettings = useUpdateWikiCostSettings(slug);

  const [pane, setPane] = useState<Pane>({ kind: "line", id: model.items[0]?.id ?? null });
  const [draft, setDraft] = useState<Draft>(() => draftFrom(model.items[0] ?? null));
  const selected = pane.kind === "line" ? pane.id : null;
  const [headline, setHeadline] = useState(String(model.headlineUsers));
  const [currency, setCurrency] = useState(model.currency);
  const [notes, setNotes] = useState(model.notes ?? "");

  function pick(item: CostItem | null) {
    setPane({ kind: "line", id: item?.id ?? null });
    setDraft(draftFrom(item));
  }

  const busy = createItem.isPending || updateItem.isPending || deleteItem.isPending;

  // The figure beside a line in the rail comes from the SAME readout the client's page
  // renders, so the two can never quote different numbers for one line.
  const monthlyById = useMemo(() => {
    const readout = buildCostReadout(model.items, model.headlineUsers);
    const out = new Map<string, { monthly: number; incomplete: boolean }>();
    for (const line of readout.lines) {
      out.set(line.itemId, { monthly: line.monthly, incomplete: line.incomplete });
    }
    for (const opt of readout.options) {
      out.set(opt.line.itemId, { monthly: opt.line.monthly, incomplete: opt.line.incomplete });
    }
    return out;
  }, [model.items, model.headlineUsers]);

  const committed = useMemo(() => committedItems(model.items), [model.items]);
  const options = useMemo(() => optionItems(model.items), [model.items]);

  async function saveLine() {
    if (!draft.name.trim()) {
      toast.error("Give the line a name");
      return;
    }
    const parsed = draftToInput(draft);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    try {
      if (selected) {
        await updateItem.mutateAsync({ itemId: selected, input: parsed.input });
      } else {
        await createItem.mutateAsync(parsed.input);
      }
      toast.success("Saved");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    }
  }

  async function removeLine() {
    if (!selected) return;
    if (!window.confirm(`Delete "${draft.name}" from this cost model?`)) return;
    try {
      await deleteItem.mutateAsync(selected);
      toast.success("Deleted");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete");
    }
  }

  async function saveModelSettings() {
    const parsedUsers = parseAmount(headline);
    if (!parsedUsers.ok) {
      toast.error(`Users isn't a number: "${headline}"`);
      return;
    }
    const users = parsedUsers.value;
    try {
      await saveSettings.mutateAsync({
        currency: currency.trim().toUpperCase(),
        // 0 is a valid head count (a client before launch), so the guard is >= 0 —
        // only a blank or non-numeric field is skipped.
        ...(users != null && users >= 0 ? { headlineUsers: Math.round(users) } : {}),
        notes: notes.trim() || null,
      });
      toast.success("Settings saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save settings");
    }
  }

  /**
   * One row in the rail. Shows the line's MONTHLY FIGURE rather than repeating its
   * pricing kind — the kind was identical on most rows, so it carried no information,
   * and the figure is what you actually scan a cost model for.
   */
  function railRow(item: CostItem) {
    const figure = monthlyById.get(item.id);
    const active = pane.kind === "line" && selected === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => pick(item)}
        className={`block w-full rounded-md px-3 py-2 text-left transition ${
          active
            ? "bg-[var(--brand-50)] text-[var(--text-1)]"
            : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
        }`}
      >
        <span className="block truncate text-[14px]" title={item.name}>
          {item.name}
        </span>
        <span className="widget-data-label mt-0.5 flex items-baseline gap-1.5 text-[10px] text-[var(--text-4)]">
          <span className="shrink-0 text-[var(--text-3)]">
            {figure
              ? `${figure.incomplete ? "≥ " : ""}${formatCostMoney(figure.monthly, model.currency)}`
              : "—"}
          </span>
          <span aria-hidden>·</span>
          <span className="truncate">{KINDS.find((k) => k.value === item.kind)?.label}</span>
        </span>
      </button>
    );
  }

  const kindHint = KINDS.find((k) => k.value === draft.kind)?.hint;

  return (
    <Modal
      open
      onClose={onClose}
      title="RUNNING COSTS"
      panelClassName="app-dialog-fixed w-full max-w-4xl"
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
        {/* ── pick ──────────────────────────────────────────────────────────── */}
        <div className="flex min-h-0 flex-col border-[var(--border-1)] md:border-r">
          {/* Pinned, not part of the scroller — see the Pane type. */}
          <button
            type="button"
            onClick={() => setPane({ kind: "settings" })}
            className={`shrink-0 border-b border-[var(--border-1)] px-3 py-2.5 text-left transition ${
              pane.kind === "settings"
                ? "bg-[var(--brand-50)] text-[var(--text-1)]"
                : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
            }`}
          >
            <span className="block truncate text-[14px]">Model settings</span>
            <span className="widget-data-label mt-0.5 block truncate text-[10px] text-[var(--text-4)]">
              {model.currency} · {model.headlineUsers.toLocaleString("en-GB")} USERS
            </span>
          </button>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {committed.length > 0 && (
              <div className="space-y-1">
                <p className="widget-data-label px-1 text-[10px] text-[var(--text-4)]">
                  In the total
                </p>
                {committed.map(railRow)}
              </div>
            )}
            {options.length > 0 && (
              <div className="space-y-1">
                {/* Named for what it MEANS, not for the flag — an option is costed and
                    deliberately left out of the total, and the rail said nothing about
                    that before, which is the most important fact about a line. */}
                <p className="widget-data-label px-1 text-[10px] text-[var(--text-4)]">
                  Options — not counted
                </p>
                {options.map(railRow)}
              </div>
            )}
            {model.items.length === 0 && (
              <p className="px-1 py-2 text-[13px] text-[var(--text-4)]">
                Nothing priced yet.
              </p>
            )}
          </div>

          <div className="shrink-0 border-t border-[var(--border-1)] p-3">
            <button
              type="button"
              onClick={() => pick(null)}
              className={`block w-full rounded-md border border-dashed border-[var(--border-2)] px-3 py-2 text-left text-[13px] transition hover:bg-[var(--surface-1)] ${
                pane.kind === "line" && selected === null ? "bg-[var(--brand-50)]" : ""
              }`}
            >
              + Add a cost line
            </button>
          </div>
        </div>

        {/* ── inspect ───────────────────────────────────────────────────────── */}
        {pane.kind === "settings" ? (
          <div className="min-h-0 space-y-4 overflow-y-auto p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="app-field-label">Headline user count</span>
                <input
                  className="app-input"
                  inputMode="numeric"
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                />
                <span className="mt-1 block text-[12px] text-[var(--text-4)]">
                  The number the banner is worked out at. Enter 0 before launch — the page
                  then shows what it costs to run with no users.
                </span>
              </label>
              <label className="block">
                <span className="app-field-label">Currency</span>
                {/* One currency per model, entered by hand — deliberately not live FX, so a
                    client-facing figure never drifts between two reloads. */}
                <input
                  className="app-input uppercase"
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                />
                <span className="mt-1 block text-[12px] text-[var(--text-4)]">
                  ISO 4217, e.g. GBP. Applies to every line in the model.
                </span>
              </label>
            </div>
            <label className="block">
              <span className="app-field-label">Note shown to the client</span>
              <textarea
                className="app-input min-h-[160px]"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              <span className="mt-1 block text-[12px] text-[var(--text-4)]">
                Sits under the headline figures on the client&rsquo;s page. Where the
                assumptions behind the model belong.
              </span>
            </label>
          </div>
        ) : (
          <div className="min-h-0 space-y-4 overflow-y-auto p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="app-field-label">Service *</span>
                <input
                  className="app-input"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Database hosting"
                />
              </label>
              <label className="block">
                <span className="app-field-label">Vendor</span>
                <input
                  className="app-input"
                  value={draft.vendor ?? ""}
                  onChange={(e) => setDraft({ ...draft, vendor: e.target.value })}
                  placeholder="Supabase"
                />
              </label>
            </div>

            <label className="block">
              <span className="app-field-label">How it is priced</span>
              <select
                className="app-select"
                value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value as CostItemKind })}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
              {kindHint && <span className="mt-1 block text-[12px] text-[var(--text-4)]">{kindHint}</span>}
            </label>

            {/* ⚠️ Sits directly under the pricing kind, not buried at the bottom: it
                decides whether every figure below counts toward the client's bill, and
                an operator must see that before they type the numbers. */}
            <label className="flex items-start gap-2.5 rounded-md border border-[var(--border-1)] p-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-700)]"
                checked={draft.included !== false}
                onChange={(e) => setDraft({ ...draft, included: e.target.checked })}
              />
              <span className="min-w-0">
                <span className="block text-[14px] text-[var(--text-1)]">
                  Include in the total
                </span>
                <span className="mt-0.5 block text-[12px] text-[var(--text-4)]">
                  {draft.included !== false
                    ? "This is part of what the app costs to run."
                    : "Priced as an OPTION — fully costed at the client's user numbers so it can be compared, but kept out of the total and the growth curve until it is chosen."}
                </span>
              </span>
            </label>

            {draft.kind !== "STEPPED" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="app-field-label">
                    {draft.kind === "PER_USER"
                      ? "Price per user / month"
                      : draft.kind === "METERED"
                        ? "Base fee / month"
                        : "Cost / month"}
                  </span>
                  <input
                    className="app-input"
                    inputMode="decimal"
                    value={draft.amountMonthly}
                    onChange={(e) => setDraft({ ...draft, amountMonthly: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="app-field-label">Annual price (if cheaper)</span>
                  <input
                    className="app-input"
                    inputMode="decimal"
                    value={draft.amountAnnual}
                    onChange={(e) => setDraft({ ...draft, amountAnnual: e.target.value })}
                  />
                  <span className="mt-1 block text-[12px] text-[var(--text-4)]">
                    Leave blank and the yearly figure is twelve monthly payments.
                  </span>
                </label>
              </div>
            )}

            {draft.kind === "METERED" && (
              <div className="space-y-4 rounded-md border border-[var(--border-1)] p-4">
                <p className="widget-data-label text-[10px] text-[var(--text-4)]">Usage</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="app-field-label">Unit</span>
                    <input
                      className="app-input"
                      value={draft.unitLabel ?? ""}
                      onChange={(e) => setDraft({ ...draft, unitLabel: e.target.value })}
                      placeholder="GB, requests, minutes"
                    />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Price per unit</span>
                    <input
                      className="app-input"
                      inputMode="decimal"
                      value={draft.unitPrice}
                      onChange={(e) => setDraft({ ...draft, unitPrice: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Units included</span>
                    <input
                      className="app-input"
                      inputMode="decimal"
                      value={draft.includedUnits}
                      onChange={(e) => setDraft({ ...draft, includedUnits: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Units per user / month</span>
                    <input
                      className="app-input"
                      inputMode="decimal"
                      value={draft.unitsPerUser}
                      onChange={(e) => setDraft({ ...draft, unitsPerUser: e.target.value })}
                    />
                  </label>
                </div>
                {/* ⚠️ Stated at the point of entry, not only on the client's page: without
                    this figure the line cannot scale, and the engine reports it as a blind
                    spot rather than costing usage at zero. */}
                <p className="text-[12px] text-[var(--warning-text)]">
                  {!draft.unitsPerUser.trim() || !draft.unitPrice.trim()
                    ? "Without units per user and a unit price, only the base fee is counted — the client's page will say so."
                    : "Usage scales with the user count."}
                </p>
              </div>
            )}

            {draft.kind === "STEPPED" && (
              <div className="space-y-3 rounded-md border border-[var(--border-1)] p-4">
                <p className="widget-data-label text-[10px] text-[var(--text-4)]">Plan bands</p>
                {draft.tiers.map((tier, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px_120px_auto]">
                    <input
                      className="app-input"
                      value={tier.label ?? ""}
                      onChange={(e) => {
                        const tiers = [...draft.tiers];
                        tiers[i] = { ...tier, label: e.target.value };
                        setDraft({ ...draft, tiers });
                      }}
                      placeholder="Team"
                    />
                    <input
                      className="app-input"
                      inputMode="numeric"
                      value={tier.upToUsers}
                      onChange={(e) => {
                        const tiers = [...draft.tiers];
                        tiers[i] = { ...tier, upToUsers: e.target.value };
                        setDraft({ ...draft, tiers });
                      }}
                      placeholder="Up to (blank = no cap)"
                    />
                    <input
                      className="app-input"
                      inputMode="decimal"
                      value={tier.amountMonthly}
                      onChange={(e) => {
                        const tiers = [...draft.tiers];
                        tiers[i] = { ...tier, amountMonthly: e.target.value };
                        setDraft({ ...draft, tiers });
                      }}
                      placeholder="£/mo"
                    />
                    <button
                      type="button"
                      className="app-button app-button-secondary app-button-xs"
                      onClick={() =>
                        setDraft({ ...draft, tiers: draft.tiers.filter((_, j) => j !== i) })
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="app-button app-button-secondary app-button-xs"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      tiers: [...draft.tiers, { upToUsers: "", amountMonthly: "0", label: "" }],
                    })
                  }
                >
                  + Add a band
                </button>
                {/* Bands must ascend and only the last may be open-ended — the API rejects
                    anything else, because `tierFor` takes the first band that covers the
                    count and an out-of-order ladder would quietly under-price. */}
                <p className="text-[12px] text-[var(--text-4)]">
                  Bands go from smallest to largest. Leave the last one&rsquo;s cap blank for
                  &ldquo;and up&rdquo;; capped at the top and the client&rsquo;s page shows a
                  minimum rather than a figure above it.
                </p>
              </div>
            )}

            <label className="block">
              <span className="app-field-label">Note</span>
              <textarea
                className="app-input min-h-[70px]"
                value={draft.notes ?? ""}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-1)] px-5 py-3">
        <div>
          {selected && (
            <button
              type="button"
              className="app-button app-button-link app-button-xs text-[var(--danger-500)]"
              onClick={() => void removeLine()}
              disabled={busy}
            >
              Delete line
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" className="app-button app-button-secondary app-button-xs" onClick={onClose}>
            Cancel
          </button>
          {pane.kind === "settings" ? (
            <button
              type="button"
              className="app-button app-button-primary app-button-xs"
              onClick={() => void saveModelSettings()}
              disabled={saveSettings.isPending}
            >
              {saveSettings.isPending ? "Saving…" : "Save settings"}
            </button>
          ) : (
            <button
              type="button"
              className="app-button app-button-primary app-button-xs"
              onClick={() => void saveLine()}
              disabled={busy}
            >
              {busy ? "Saving…" : selected ? "Save line" : "Add line"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
