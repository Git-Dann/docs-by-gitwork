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

  return (
    <Modal open onClose={() => !busy && onClose()} title={title} panelClassName="w-full max-w-xl">
      <div className="max-h-[70vh] space-y-5 overflow-y-auto px-5 py-4" {...dataProps}>
        <p className="text-[13px] leading-5 text-[var(--text-3)]">{intro}</p>

        <section aria-labelledby="dash-shown">
          <h3 id="dash-shown" className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]">
            On the dashboard
          </h3>
          {ordered.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--text-3)]">Nothing yet. Add something below.</p>
          ) : (
            <ol className="mt-2 divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
              {ordered.map((id, i) => {
                const def = HQ_BLOCKS[id];
                const hint = hintFor?.(id, true) ?? null;
                const pinned = id === "today";
                const fixed = lockMode === "respect" && lockedByRole.includes(id);
                const isLocked = lockMode === "edit" && locked.includes(id);
                return (
                  <li key={id} className="flex items-center gap-3 px-3 py-2.5" data-dash-block={id}>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-1)]">
                        {def.label}
                        {fixed || isLocked ? (
                          <LockClosedIcon aria-hidden className="h-3.5 w-3.5 text-[var(--text-4)]" />
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-3)]">
                        {hint ?? (fixed ? `${def.description} Your role keeps this on.` : def.description)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {pinned ? (
                        <span className="px-1 font-mono text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]">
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

        {hidden.length > 0 ? (
          <section aria-labelledby="dash-hidden">
            <h3 id="dash-hidden" className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]">
              Not on it
            </h3>
            <ul className="mt-2 divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
              {hidden.map((id) => {
                const def = HQ_BLOCKS[id];
                const hint = hintFor?.(id, false) ?? null;
                const isNew = fresh.includes(id);
                return (
                  <li key={id} className="flex items-center gap-3 px-3 py-2.5" data-dash-block={id}>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm text-[var(--text-2)]">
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
          </section>
        ) : null}

        <div className="flex items-start justify-between gap-4 rounded-[10px] border border-[var(--border-2)] px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-1)]">Group into tabs</p>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-3)]">
              Keep Today&rsquo;s figures and Needs you on top and put the rest behind tabs, one at a time. Good for a busy
              dashboard; leave it off for one page.
            </p>
          </div>
          <Switch checked={tabs} onChange={setTabs} label={`Group into tabs: ${tabs ? "on" : "off"}`} disabled={busy} />
        </div>

        {error ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            {error}
          </p>
        ) : null}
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
