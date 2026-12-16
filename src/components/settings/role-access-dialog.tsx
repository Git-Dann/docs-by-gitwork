"use client";

// One role's access (§383), opened from its row on Settings → Roles. Super Admin only, like the page.
//
// The same list one member's Access dialog shows, for a whole role: product groups, each "n of m",
// sub-permissions indented under their module and blocked until it's on. HR records and expenses
// are given to one person at a time, never by a business's own role, so those rows say so instead
// of offering a box. Saving here saves this role only; everyone holding it updates within minutes.

import { useMemo, useState } from "react";
import { ChevronRightIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { PermissionLabel } from "@/components/settings/permission-label";
import { isSubRow, needsParent, parentLabel } from "@/components/settings/team/permission-groups";
import { cn } from "@/lib/format";
import { ALL_PERMISSION_IDS, PERMISSION_CATALOG, PER_PERSON_PERMISSION_IDS, type PermissionDef } from "@/types/auth";

function matches(perm: PermissionDef, product: string, q: string): boolean {
  if (!q) return true;
  const hay = `${product} ${perm.label} ${perm.description}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function RoleAccessDialog({
  label,
  builtIn,
  start,
  defaults,
  onClose,
  onSave,
}: {
  /** The role's name, as the business calls it. */
  label: string;
  /** A built-in role can hold per-person permissions by role; a business's own role can't. */
  builtIn: boolean;
  /** What the role can do now. */
  start: readonly string[];
  /** Foundry's defaults for a built-in role, offered as a starting point. */
  defaults?: readonly string[];
  onClose: () => void;
  /** Saves the role's list. Throws with a message to show when it can't. */
  onSave: (permissions: string[]) => Promise<void>;
}) {
  const [perms, setPerms] = useState<string[]>(() => [...start]);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  // Groups start closed: the counts say where to look, and a search opens what it finds.
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const q = query.trim().toLowerCase();
  const granted = useMemo(() => new Set(perms), [perms]);
  const dirty = !sameList(perms, start);
  const onCount = perms.filter((id) => ALL_PERMISSION_IDS.includes(id)).length;
  const atDefaults = !!defaults && sameList(perms, defaults);

  const groups = PERMISSION_CATALOG.map((g) => ({ group: g, rows: g.permissions.filter((p) => matches(p, g.product, q)) })).filter(
    (g) => g.rows.length > 0,
  );

  const toggle = (id: string) => setPerms((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleOpen = (product: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(product)) next.delete(product);
      else next.add(product);
      return next;
    });

  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirmingDiscard(true);
    else onClose();
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(perms);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={requestClose} labelledById="role-access-title" panelClassName="app-dialog-fixed w-full max-w-2xl">
      <div data-role-access className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border-2)] px-5 py-4">
        <div className="min-w-0">
          <h2 id="role-access-title" className="truncate text-base font-semibold text-[var(--text-1)]">
            What {label} can do
          </h2>
          <p className="text-xs text-[var(--text-4)]">
            {onCount} of {ALL_PERMISSION_IDS.length} switched on. Change one person from their Access on Members.
          </p>
        </div>
        <Button type="button" variant="tertiary" size="icon-sm" onClick={requestClose} aria-label="Close">
          <XMarkIcon className="h-4 w-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        <label className="relative block">
          <span className="sr-only">Find a permission</span>
          <MagnifyingGlassIcon
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a permission: rates, Slack, delete…"
            className="app-input pl-9 text-base sm:text-sm"
          />
        </label>

        {groups.length === 0 ? (
          <p className="py-4 text-sm text-[var(--text-3)]">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>
        ) : (
          <div className="divide-y divide-[var(--border-3)]">
            {groups.map(({ group, rows }) => {
              const isOpen = !!q || open.has(group.product);
              const n = group.permissions.filter((p) => granted.has(p.id)).length;
              return (
                <div key={group.product}>
                  <button
                    type="button"
                    onClick={() => toggleOpen(group.product)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-2 py-2.5 text-left"
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className={cn("h-4 w-4 shrink-0 text-[var(--text-4)] transition-transform", isOpen && "rotate-90")}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text-1)]">{group.product}</span>
                    <span
                      className={cn(
                        "shrink-0 text-xs tabular-nums",
                        n === 0 ? "text-[var(--text-4)]" : n === group.permissions.length ? "text-[var(--brand-700)]" : "text-[var(--text-3)]",
                      )}
                    >
                      {n} of {group.permissions.length}
                    </span>
                  </button>
                  {isOpen ? (
                    <div className="pb-2">
                      {rows.map((perm) => {
                        const sub = isSubRow(perm, group);
                        if (!builtIn && PER_PERSON_PERMISSION_IDS.includes(perm.id)) {
                          return (
                            <div key={perm.id} className={cn("flex items-start gap-2.5 py-2 pr-1", sub ? "pl-11" : "pl-6")}>
                              <span aria-hidden className="mt-0.5 w-4 shrink-0 text-center text-[var(--text-4)]">
                                –
                              </span>
                              <PermissionLabel
                                perm={perm}
                                note={<span className="text-[11px] text-[var(--text-4)]">Given per person, on Members</span>}
                              />
                            </div>
                          );
                        }
                        const checked = granted.has(perm.id);
                        const blocked = needsParent(perm.id, granted, checked);
                        const needs = blocked ? parentLabel(perm.id) : null;
                        return (
                          <label
                            key={perm.id}
                            title={needs ? `Turn on ${needs} first` : undefined}
                            className={cn(
                              "flex items-start gap-2.5 py-2 pr-1",
                              sub ? "pl-11" : "pl-6",
                              blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                            )}
                          >
                            <input
                              type="checkbox"
                              className="app-checkbox mt-0.5 shrink-0"
                              checked={checked}
                              onChange={() => toggle(perm.id)}
                              disabled={saving || blocked}
                              aria-label={perm.label}
                            />
                            <PermissionLabel perm={perm} />
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
        {confirmingDiscard ? (
          <>
            <p className="mr-auto text-sm text-[var(--text-2)]">Discard your changes?</p>
            <Button type="button" variant="secondary" onClick={() => setConfirmingDiscard(false)}>
              Keep editing
            </Button>
            <Button type="button" variant="danger" onClick={onClose}>
              Discard
            </Button>
          </>
        ) : (
          <>
            {error ? (
              <p role="alert" className="mr-auto min-w-0 text-sm text-[var(--danger-500)]">
                {error}
              </p>
            ) : defaults ? (
              <Button
                type="button"
                variant="tertiary"
                className="mr-auto"
                onClick={() => setPerms([...defaults])}
                disabled={saving || atDefaults}
                title="Foundry's starting point for this role. Nothing changes until you save."
              >
                Use Foundry&rsquo;s defaults
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={() => void save()} loading={saving} disabled={!dirty}>
              Save
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
