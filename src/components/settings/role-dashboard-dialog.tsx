"use client";

// A role's HQ dashboard (§381), on Settings → Roles. Super Admin only, like the page.
//
// Pick what the role's dashboard shows, top to bottom, and whether it's grouped into tabs.
// It only orders and hides: someone still sees only what their permissions allow, and a
// block this role can't use is marked so nobody expects it to appear.

import { useMemo, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, EyeSlashIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { updateRoleDashboard, type WorkspaceRoleRow } from "@/lib/api";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import { hqPresetFor } from "@/lib/hq-tiles";
import {
  HQ_BLOCKS,
  HQ_BLOCK_IDS,
  defaultLayout,
  roleCanSeeBlock,
  sameLayout,
  type HqBlockId,
  type HqLayout,
} from "@/lib/hq-layout";
import { isAtLeast } from "@/types/auth";

/** Blocks a business can put on a dashboard today. Care's screens are hidden (§277). */
const OFFERED: readonly HqBlockId[] = HQ_BLOCK_IDS.filter((b) => b !== "care" || CARE_UI_VISIBLE);

export function RoleDashboardDialog({
  role,
  permissions,
  current,
  onClose,
  onSaved,
}: {
  role: WorkspaceRoleRow;
  /** What the role can do (its matrix column, or the custom role's own list). */
  permissions: readonly string[];
  /** The role's saved layout, or null when it's on Foundry's default. */
  current: HqLayout | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const isAdmin = isAtLeast(role.level, "ADMIN");
  const fallback = useMemo(
    () => defaultLayout(hqPresetFor({ role: role.level, permissions, isExternal: false })),
    [role.level, permissions],
  );
  const start = current ?? fallback;
  const [blocks, setBlocks] = useState<HqBlockId[]>(() => start.blocks.filter((b) => OFFERED.includes(b)));
  const [tabs, setTabs] = useState(start.tabs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Today's figures always sit at the top when shown: they summarise what's below them.
  const ordered = blocks.includes("today") ? ["today" as HqBlockId, ...blocks.filter((b) => b !== "today")] : blocks;
  const hidden = OFFERED.filter((b) => !blocks.includes(b));
  const draft: HqLayout = { blocks: ordered, tabs };
  const onDefault = sameLayout({ ...fallback, blocks: fallback.blocks.filter((b) => OFFERED.includes(b)) }, draft);

  const move = (id: HqBlockId, by: -1 | 1) =>
    setBlocks((prev) => {
      const list = prev.includes("today") ? ["today" as HqBlockId, ...prev.filter((b) => b !== "today")] : [...prev];
      const i = list.indexOf(id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= list.length || list[j] === "today") return list;
      [list[i], list[j]] = [list[j], list[i]];
      return list;
    });

  async function save(layout: HqLayout | null) {
    setBusy(true);
    setError(null);
    try {
      await updateRoleDashboard(role.key, layout);
      await onSaved(layout ? `${role.label}'s dashboard saved` : `${role.label} is back on Foundry's dashboard`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the dashboard");
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title={`${role.label}'s dashboard`} panelClassName="w-full max-w-xl">
      <div className="max-h-[70vh] space-y-5 overflow-y-auto px-5 py-4" data-role-dashboard={role.key}>
        <p className="text-[13px] leading-5 text-[var(--text-3)]">
          What everyone with this role sees on HQ, top to bottom. It only arranges: nobody sees something their access
          doesn&rsquo;t allow.
          {current ? null : " This role is on Foundry's dashboard for its kind of work; change anything to make it its own."}
        </p>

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
                const visible = roleCanSeeBlock(id, permissions, isAdmin);
                const pinned = id === "today";
                return (
                  <li key={id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--text-1)]">{def.label}</p>
                      <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-3)]">
                        {visible ? def.description : "This role can't see it yet. Give it access in the table below for it to appear."}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {pinned ? (
                        <span className="px-1 font-mono text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]">Always first</span>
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
                      <Button
                        type="button"
                        variant="tertiary"
                        size="icon-sm"
                        aria-label={`Take ${def.label} off`}
                        title="Take off"
                        disabled={busy}
                        onClick={() => setBlocks((prev) => prev.filter((b) => b !== id))}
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
                const visible = roleCanSeeBlock(id, permissions, isAdmin);
                return (
                  <li key={id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-[var(--text-2)]">{def.label}</p>
                      <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-4)]">
                        {visible ? def.description : "This role can't see it yet."}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      disabled={busy}
                      onClick={() => setBlocks((prev) => [...prev, id])}
                    >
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
        {current ? (
          <Button type="button" variant="tertiary" className="mr-auto" disabled={busy} onClick={() => void save(null)}>
            Use Foundry&rsquo;s dashboard
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          loading={busy}
          disabled={ordered.length === 0 || (!current && onDefault)}
          onClick={() => void save(draft)}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}
