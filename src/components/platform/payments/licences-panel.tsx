"use client";

/**
 * Platform → Payments → Licences (CLAUDE.md §422): licence codes for marketplace and deal sales.
 * Make a batch (plan, seats, length, uses, expiry, note), see the codes ONCE with a CSV to
 * download, list them by their first four characters with how often each was used, and archive.
 * docs/setup/licences.md is how Dan uses it.
 */

import { useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { cn, formatRelative } from "@/lib/format";
import { MAX_LICENCE_BATCH, describeLicenceLength } from "@/lib/licence-rules";
import { usePlatformPlans } from "@/hooks/use-platform";
import { useArchiveLicence, useCreateLicences, useLicences } from "@/hooks/use-payments";
import { ConfirmAction, FIELD_LABEL, Pill, formatDay } from "@/components/platform/payments/shared";

function downloadCsv(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `foundry-licences-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function NewLicencesDialog({ onClose }: { onClose: () => void }) {
  const plans = usePlatformPlans();
  const create = useCreateLicences();
  const live = (plans.data?.plans ?? []).filter((p) => !p.archivedAt);
  const [planId, setPlanId] = useState("");
  const [seats, setSeats] = useState("");
  const [perpetual, setPerpetual] = useState(false);
  const [months, setMonths] = useState("12");
  const [uses, setUses] = useState("1");
  const [expires, setExpires] = useState("");
  const [note, setNote] = useState("");
  const [count, setCount] = useState("1");
  const field = "app-input w-full text-base sm:text-sm";
  const chosen = planId || live[0]?.id || "";
  const plan = live.find((p) => p.id === chosen);
  const n = Number(count);
  const made = create.data;

  if (made) {
    return (
      <ConfirmAction
        title={made.codes.length === 1 ? "Your licence code" : `${made.codes.length} licence codes`}
        confirmLabel="Done"
        pending={false}
        error={null}
        onClose={onClose}
        onConfirm={onClose}
        effect={<>This is the only time these codes are shown. Download the CSV or copy them now: Foundry keeps only a fingerprint of each.</>}
      >
        <ul className="max-h-[240px] space-y-1 overflow-y-auto rounded-[6px] border border-[var(--border-2)] p-3 font-mono text-sm" aria-label="Codes">
          {made.codes.map((c) => (
            <li key={c} className="select-all break-all">
              {c}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => downloadCsv(made.csv)}>
            Download CSV
          </button>
          <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => void navigator.clipboard?.writeText(made.codes.join("\n"))}>
            Copy codes
          </button>
        </div>
      </ConfirmAction>
    );
  }

  return (
    <ConfirmAction
      title="New licence codes"
      confirmLabel={n > 1 ? `Make ${n} codes` : "Make code"}
      disabled={!chosen || !Number.isInteger(n) || n < 1 || n > MAX_LICENCE_BATCH}
      pending={create.isPending}
      error={create.error instanceof Error ? create.error.message : null}
      onClose={onClose}
      onConfirm={() =>
        create.mutate({
          planId: chosen,
          seats: seats.trim() ? Number(seats) : null,
          months: perpetual ? null : Number(months),
          maxRedemptions: Number(uses),
          expiresAt: expires || null,
          note: note.trim() || null,
          count: n,
        })
      }
      effect={
        plan ? (
          <>
            {n > 1 ? `${n} codes` : "One code"} for <strong>{plan.name}</strong>, {perpetual ? "for good" : describeLicenceLength(Number(months) || 0).toLowerCase()}
            {seats.trim() ? `, up to ${seats} people` : ""}, each usable {Number(uses) === 1 ? "once" : `${uses} times`}
            {expires ? `, until ${formatDay(`${expires}T12:00:00Z`)}` : ""}. The business needs no card.
          </>
        ) : (
          "Make a plan first, in Platform → Plans."
        )
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5 sm:col-span-2">
          <span className={FIELD_LABEL}>Plan</span>
          <select className="app-select w-full" value={chosen} onChange={(e) => setPlanId(e.target.value)}>
            {live.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Seats</span>
          <input className={field} type="number" min={1} inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} placeholder="The plan's limit" />
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Months</span>
          <input
            className={field}
            type="number"
            min={1}
            max={120}
            inputMode="numeric"
            value={perpetual ? "" : months}
            disabled={perpetual}
            onChange={(e) => setMonths(e.target.value)}
            placeholder="For good"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-[var(--text-2)] sm:col-span-2">
          <input type="checkbox" className="app-checkbox shrink-0" checked={perpetual} onChange={(e) => setPerpetual(e.target.checked)} />
          <span>For good (a lifetime deal)</span>
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Uses per code</span>
          <input className={field} type="number" min={1} inputMode="numeric" value={uses} onChange={(e) => setUses(e.target.value)} />
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>How many codes</span>
          <input className={field} type="number" min={1} max={MAX_LICENCE_BATCH} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
        <div className="space-y-1.5">
          <span className={FIELD_LABEL}>Redeem by</span>
          <DatePicker aria-label="Redeem by" placeholder="No date" value={expires} onChange={(v: string) => setExpires(v)} />
        </div>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Note</span>
          <input className={field} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="AppSumo, March" />
        </label>
      </div>
    </ConfirmAction>
  );
}

export function LicencesPanel() {
  const licences = useLicences();
  const archive = useArchiveLicence();
  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState<{ id: string; prefix: string } | null>(null);

  return (
    <div className="space-y-3">
      {creating ? <NewLicencesDialog onClose={() => setCreating(false)} /> : null}
      {archiving ? (
        <ConfirmAction
          danger
          title="Archive licence code"
          confirmLabel="Archive"
          pending={archive.isPending}
          error={archive.error instanceof Error ? archive.error.message : null}
          onClose={() => setArchiving(null)}
          onConfirm={() => archive.mutate(archiving.id, { onSuccess: () => setArchiving(null) })}
          effect={
            <>
              Nobody can use <strong className="font-mono">{archiving.prefix}…</strong> from now on. Businesses already licensed by it keep their licence.
            </>
          }
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[13px] text-[var(--text-3)]">Codes for selling Foundry outside Stripe. A business that redeems one needs no card. Works without Stripe.</p>
        <button type="button" className="app-button app-button-primary app-button-sm sm:ml-auto" onClick={() => setCreating(true)}>
          New codes
        </button>
      </div>
      {licences.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : licences.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          Could not load licence codes.
        </p>
      ) : !licences.data?.licences.length ? (
        <p className="text-sm text-[var(--text-3)]">No licence codes yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-3)]" aria-label="Licence codes">
          {licences.data.licences.map((l) => (
            <li key={l.id} className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3", l.archivedAt && "opacity-60")}>
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[var(--text-1)]">{l.codePrefix}…</span>
                  <span className="text-sm text-[var(--text-2)]">{l.planName}</span>
                  {l.archivedAt ? <Pill tone="neutral">Archived</Pill> : l.redemptions >= l.maxRedemptions ? <Pill tone="green">Used</Pill> : null}
                </span>
                <span className="block font-mono text-[11px] text-[var(--text-4)]">
                  {describeLicenceLength(l.months)}
                  {l.seats ? ` · ${l.seats} seats` : ""} · used {l.redemptions} of {l.maxRedemptions}
                  {l.expiresAt ? ` · redeem by ${formatDay(l.expiresAt)}` : ""} · made {formatRelative(l.createdAt)}
                  {l.note ? ` · ${l.note}` : ""}
                </span>
                {l.redeemedBy.length ? (
                  <span className="block text-[12px] text-[var(--text-3)]">
                    {l.redeemedBy
                      .slice(0, 3)
                      .map((r) => r.name)
                      .join(", ")}
                    {l.redeemedBy.length > 3 ? ` and ${l.redeemedBy.length - 3} more` : ""}
                  </span>
                ) : null}
              </span>
              {!l.archivedAt ? (
                <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setArchiving({ id: l.id, prefix: l.codePrefix })}>
                  Archive
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
