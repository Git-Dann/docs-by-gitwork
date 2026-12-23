"use client";

// The one dashboard editor (§381, §382): a role's on Settings → Roles, and each person's own
// from HQ's "Edit dashboard". Pick what's shown, top to bottom, and whether it's grouped into
// tabs. It only arranges: nobody sees something their access doesn't allow.
//
// Locks: on a role's dashboard a Super Admin can lock a block on ("edit"); on a person's own,
// a block their role locks can be moved but not taken off ("respect").

import { useState, type ReactNode } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeSlashIcon,
  LockClosedIcon,
  LockOpenIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/format";
import { HQ_BLOCKS, type HqBlockId, type HqLayout } from "@/lib/hq-layout";

export type DashboardLockMode = "edit" | "respect" | "none";

/** Today's figures always sit at the top when shown: they summarise what's below them. */
const todayFirst = (list: readonly HqBlockId[]): HqBlockId[] =>
  list.includes("today") ? ["today", ...list.filter((b) => b !== "today")] : [...list];

export function DashboardEditorDialog({
  title,
  intro,
  start,
  offered,
  hintFor,
  lockMode = "none",
  lockedByRole = [],
  fresh = [],
  isUnchanged,
  reset,
  onSave,
  onClose,
  dataAttr,
}: {
  title: string;
  intro: ReactNode;
  /** The layout the editor opens on. */
  start: HqLayout;
  /** Every block that may go on this dashboard, in the order "Not on it" lists them. */
  offered: readonly HqBlockId[];
  /** In place of a block's description when it can't be seen (a role's editor); null when it can. */
  hintFor?: (id: HqBlockId, shown: boolean) => string | null;
  lockMode?: DashboardLockMode;
  /** "respect" mode: blocks the role locks on, which can't be taken off. */
  lockedByRole?: readonly HqBlockId[];
  /** Blocks to mark New: the role has gained them since this person made the dashboard their own. */
  fresh?: readonly HqBlockId[];
  /** True when the draft is what's already there, so Save has nothing to do. */
  isUnchanged: (draft: HqLayout) => boolean;
  /** A way back: "Use Foundry's dashboard", "Use my role's dashboard". */
  reset?: { label: string; run: () => Promise<void> };
  onSave: (draft: HqLayout) => Promise<void>;
  onClose: () => void;
  /** `data-*` hook for tests: [name, value]. */
  dataAttr?: [string, string];
}) {
  const [blocks, setBlocks] = useState<HqBlockId[]>(() => todayFirst(start.blocks.filter((b) => offered.includes(b))));
  const [tabs, setTabs] = useState(start.tabs);
  const [locked, setLocked] = useState<HqBlockId[]>(() => (lockMode === "edit" ? [...(start.locked ?? [])] : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ordered = todayFirst(blocks);
  const hidden = offered.filter((b) => !blocks.includes(b));
  const draft: HqLayout = {
    blocks: ordered,
    tabs,
    ...(lockMode === "edit" && locked.length ? { locked: ordered.filter((b) => locked.includes(b)) } : {}),
  };

  const move = (id: HqBlockId, by: -1 | 1) =>
    setBlocks((prev) => {
      const list = todayFirst(prev);
      const i = list.indexOf(id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= list.length || list[j] === "today") return list;
      [list[i], list[j]] = [list[j], list[i]];
      return list;
    });

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the dashboard");
      setBusy(false);
    }
  }

  const dataProps = dataAttr ? { [`data-${dataAttr[0]}`]: dataAttr[1] } : {};

  const lockedCount = lockMode === "edit" ? locked.length : ordered.filter((b) => lockedByRole.includes(b)).length;

  // Two columns, like Edit client (§389, §392): what's on it, in order, on the left; what can be
  // added, and the tabs switch, on the right. Rows on the left are one line, so a full dashboard
  // fits without scrolling; a block's description is on its name's tooltip.
  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={title}
      panelClassName="flex w-full max-w-4xl flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-2rem)]"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto sm:flex-row sm:overflow-hidden" {...dataProps}>
        <section
          aria-labelledby="dash-shown"
          className="flex shrink-0 flex-col border-b border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-4 sm:min-h-0 sm:w-[46%] sm:border-b-0 sm:border-r sm:px-5"
        >
          <div className="flex items-baseline justify-between gap-3">
            <h3 id="dash-shown" className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]">
              On the dashboard · {ordered.length}
            </h3>
            {lockedCount ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-4)]">
                <LockClosedIcon aria-hidden className="h-3 w-3" />
                {lockedCount} locked on
              </span>
            ) : null}
          </div>
          {ordered.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--text-3)]">Nothing yet. Add something from the right.</p>
          ) : (
            <ol className="mt-3 space-y-1 sm:min-h-0 sm:flex-1 sm:overflow-y-auto">
              {ordered.map((id, i) => {
                const def = HQ_BLOCKS[id];
                const hint = hintFor?.(id, true) ?? null;
                const pinned = id === "today";
                const fixed = lockMode === "respect" && lockedByRole.includes(id);
                const isLocked = lockMode === "edit" && locked.includes(id);
                const note = hint ?? (fixed ? "Your role keeps this on." : null);
                return (
                  <li
                    key={id}
                    className="flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] py-1.5 pl-2.5 pr-1"
                    data-dash-block={id}
                  >
                    <span className="w-5 shrink-0 text-right font-mono text-[11px] text-[var(--text-4)]">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-1)]" title={def.description}>
                        <span className="truncate">{def.label}</span>
                        {fixed || isLocked ? (
                          <LockClosedIcon aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
                        ) : null}
                      </p>
                      {note ? (
                        <p className={cn("text-[11px] leading-4", hint ? "text-[var(--warning-text)]" : "text-[var(--text-4)]")}>
                          {note}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center">
                      {pinned ? (
                        <span className="px-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]">
                          Always first
                        </span>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="tertiary"
                            size="icon-sm"
                            aria-label={`Move ${def.label} up`}
                            title="Move up"
                            disabled={busy || i === 0 || ordered[i - 1] === "today"}
                            onClick={() => move(id, -1)}
                          >
                            <ArrowUpIcon aria-hidden className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="tertiary"
                            size="icon-sm"
                            aria-label={`Move ${def.label} down`}
                            title="Move down"
                            disabled={busy || i === ordered.length - 1}
                            onClick={() => move(id, 1)}
                          >
                            <ArrowDownIcon aria-hidden className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                      {lockMode === "edit" ? (
                        <Button
                          type="button"
                          variant="tertiary"
                          size="icon-sm"
                          aria-label={isLocked ? `Unlock ${def.label}` : `Lock ${def.label} on`}
                          aria-pressed={isLocked}
                          title={isLocked ? "Locked on: people can't take it off. Click to unlock" : "Lock on, so people can't take it off"}
                          disabled={busy}
                          className={cn(isLocked && "text-[var(--text-1)]")}
                          onClick={() =>
                            setLocked((prev) => (prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]))
                          }
                        >
                          {isLocked ? (
                            <LockClosedIcon aria-hidden className="h-4 w-4" />
                          ) : (
                            <LockOpenIcon aria-hidden className="h-4 w-4" />
                          )}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="tertiary"
                        size="icon-sm"
                        aria-label={fixed ? `${def.label} is kept on by your role` : `Take ${def.label} off`}
                        title={fixed ? "Your role keeps this on" : "Take off"}
                        disabled={busy || fixed}
                        onClick={() => {
                          setBlocks((prev) => prev.filter((b) => b !== id));
                          setLocked((prev) => prev.filter((b) => b !== id));
                        }}
                      >
                        <EyeSlashIcon aria-hidden className="h-4 w-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <div className="flex min-w-0 shrink-0 flex-col px-4 py-4 sm:min-h-0 sm:flex-1 sm:shrink sm:h-[min(600px,calc(100dvh-12rem))] sm:px-6">
          <p className="text-[13px] leading-5 text-[var(--text-3)]">{intro}</p>

          <section aria-labelledby="dash-hidden" className="mt-5 flex flex-col sm:min-h-0 sm:flex-1">
            <h3 id="dash-hidden" className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]">
              Not on it · {hidden.length}
            </h3>
            {hidden.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--text-4)]">Everything is on the dashboard.</p>
            ) : (
              <ul className="mt-3 divide-y sm:min-h-0 sm:flex-1 divide-[var(--border-2)] sm:overflow-y-auto">
                {hidden.map((id) => {
                  const def = HQ_BLOCKS[id];
                  const hint = hintFor?.(id, false) ?? null;
                  const isNew = fresh.includes(id);
                  return (
                    <li key={id} className="flex items-center gap-3 py-2.5" data-dash-block={id}>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-1)]">
                          {def.label}
                          {isNew ? (
                            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--brand-700)]">New</span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-4)]">{hint ?? def.description}</p>
                      </div>
                      <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={() => setBlocks((prev) => [...prev, id])}>
                        <PlusIcon aria-hidden className="h-3.5 w-3.5" />
                        Add
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <div className="mt-4 flex shrink-0 items-start justify-between gap-4 border-t border-[var(--border-2)] pt-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--text-1)]">Group into tabs</p>
              <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-3)]">
                Today&rsquo;s figures and Needs you stay on top; the rest go behind tabs.
              </p>
            </div>
            <Switch checked={tabs} onChange={setTabs} label={`Group into tabs: ${tabs ? "on" : "off"}`} disabled={busy} />
          </div>

          {error ? (
            <p role="alert" className="mt-3 text-sm text-[var(--danger-500)]">
              {error}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
        {reset ? (
          <Button type="button" variant="tertiary" className="mr-auto" disabled={busy} onClick={() => void run(reset.run)}>
            {reset.label}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          loading={busy}
          disabled={ordered.length === 0 || isUnchanged(draft)}
          onClick={() => void run(() => onSave(draft))}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}
