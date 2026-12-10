"use client";

// Roles & Permissions matrix editor — Super Admin only (gated by the section page
// and the /api/roles/permissions route). Defines what each configurable role
// (Admin / Staff / Developer) can do across every product. Super Admin is shown as
// a locked, all-on column for clarity; it always has everything. Saving recomputes
// every member's effective permissions server-side.

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckIcon, ChevronRightIcon, LockClosedIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { isSubRow, needsParent, parentLabel } from "@/components/settings/team/permission-groups";
import { cn } from "@/lib/format";
import { getRolePermissions, updateRolePermissions } from "@/lib/api";
import {
  ALL_PERMISSION_IDS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLES,
  type ConfigurableRoleId,
  type PermissionDef,
  type RoleMatrix,
} from "@/types/auth";
import { PermissionLabel } from "@/components/settings/permission-label";

// The matrix edits three roles. Super Admin always has everything (shown locked), and
// Guests get nothing by role: each guest is granted access per person on Members.
const CONFIGURABLE: ConfigurableRoleId[] = ["ADMIN", "STAFF", "DEVELOPER"];
const COLUMNS = ROLES.filter((r) => r.id === "SUPER_ADMIN" || (CONFIGURABLE as string[]).includes(r.id));
const ROLE_LABEL = new Map<string, string>(ROLES.map((r) => [r.id, r.label]));

// Shared column template: permission label + one column per role shown.
const GRID = "grid grid-cols-[minmax(0,1fr)_repeat(4,92px)] items-center gap-x-2";

// What the roles can't change, said once at the bottom so the page is the whole picture: these
// are fixed by role or given per person, so they have no box to tick (§289).
const FIXED_RULES: { what: string; who: string }[] = [
  { what: "Starters: open, copy and download", who: "Everyone inside the business" },
  { what: "My work, and reading the Handbook", who: "Everyone inside the business" },
  { what: "Editing the Handbook", who: "Admins and Super Admins" },
  { what: "Analytics, the Curator, DevSignal's scoring", who: "Super Admins" },
  { what: "This page, and Labs", who: "Super Admins" },
  { what: "The Platform console", who: "Platform admins only" },
  { what: "HR records, personal details, expenses", who: "Given to one person at a time, on Members" },
  { what: "Guests", who: "Start with nothing; switch on what each one needs, on Members" },
];

const ROLE_BLURB: Record<string, string> = {
  SUPER_ADMIN: "Everything, always. Can't be changed.",
  ADMIN: "Runs the workspace.",
  STAFF: "Operations and HR.",
  DEVELOPER: "Their own clients and project tools.",
};

function matches(perm: PermissionDef, product: string, q: string): boolean {
  if (!q) return true;
  const hay = `${product} ${perm.label} ${perm.description}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

function sameMatrix(a: RoleMatrix, b: RoleMatrix): boolean {
  return CONFIGURABLE.every(
    (role) => a[role].length === b[role].length && [...a[role]].sort().join() === [...b[role]].sort().join(),
  );
}

export function RolesSection() {
  const toast = useToast();
  const [matrix, setMatrix] = useState<RoleMatrix | null>(null);
  const [initial, setInitial] = useState<RoleMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // Every product group starts open, so you land on what each role can actually do.
  const [open, setOpen] = useState<Set<string>>(() => new Set(PERMISSION_CATALOG.map((g) => g.product)));
  const allOpen = open.size === PERMISSION_CATALOG.length;
  const toggleOpen = (product: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(product)) next.delete(product);
      else next.add(product);
      return next;
    });
  const toggleAll = () =>
    setOpen(allOpen ? new Set() : new Set(PERMISSION_CATALOG.map((g) => g.product)));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { matrix } = await getRolePermissions();
      setMatrix(matrix);
      setInitial(matrix);
    } catch {
      setError("Couldn't load the roles.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = useMemo(
    () => (matrix && initial ? !sameMatrix(matrix, initial) : false),
    [matrix, initial],
  );

  // Leaving the page with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  function toggle(role: ConfigurableRoleId, id: string) {
    setMatrix((prev) => {
      if (!prev) return prev;
      const set = new Set(prev[role]);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return { ...prev, [role]: [...set] };
    });
  }

  function restoreDefaults() {
    setMatrix({
      ADMIN: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
      STAFF: [...DEFAULT_ROLE_PERMISSIONS.STAFF],
      DEVELOPER: [...DEFAULT_ROLE_PERMISSIONS.DEVELOPER],
      GUEST: [...DEFAULT_ROLE_PERMISSIONS.GUEST],
    });
    setConfirmRestore(false);
  }

  async function save() {
    if (!matrix) return;
    setSaving(true);
    setError(null);
    try {
      const { matrix: saved } = await updateRolePermissions(matrix);
      setMatrix(saved);
      setInitial(saved);
      toast.success("Roles saved", "Everyone's access updates within five minutes.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed";
      setError(message);
      toast.error("Couldn't save the roles", message);
    } finally {
      setSaving(false);
    }
  }

  const total = ALL_PERMISSION_IDS.length;
  const onCount = (role: ConfigurableRoleId) => (matrix ? matrix[role].filter((id) => ALL_PERMISSION_IDS.includes(id)).length : 0);
  const groups = PERMISSION_CATALOG.map((g) => ({ ...g, shown: g.permissions.filter((p) => matches(p, g.product, q)) })).filter(
    (g) => g.shown.length > 0,
  );

  return (
    <div className="proposal-form-theme space-y-8">
      {/* The four roles at a glance: what each is for and how much it has switched on. */}
      <section aria-label="Roles" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((r) => {
          const locked = !r.configurable;
          const n = locked ? total : onCount(r.id as ConfigurableRoleId);
          const pct = Math.round((n / Math.max(1, total)) * 100);
          return (
            <div key={r.id} className="rounded-[12px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4">
              <p className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-3)]">
                {locked ? <LockClosedIcon aria-hidden className="h-3 w-3" /> : null}
                {r.label}
              </p>
              <p className="mt-2 font-[family-name:var(--font-display)] text-[28px] leading-none text-[var(--text-1)]">
                {n}
                <span className="ml-1 text-sm font-normal text-[var(--text-4)]">of {total}</span>
              </p>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2,var(--border-1))]">
                <div className="h-full rounded-full bg-[var(--brand-600)] transition-[width] duration-500" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2.5 text-[12px] leading-[18px] text-[var(--text-3)]">{ROLE_BLURB[r.id] ?? r.description}</p>
            </div>
          );
        })}
      </section>

      <SettingsCard
        title="What each role can do"
        description="The defaults for each role. Change one person from their Access on Members."
        right={
          matrix ? (
            <>
              <Button type="button" variant="tertiary" size="xs" onClick={toggleAll}>
                {allOpen ? "Collapse all" : "Expand all"}
              </Button>
              <Button type="button" variant="secondary" size="xs" onClick={() => setConfirmRestore(true)}>
                Restore defaults
              </Button>
            </>
          ) : null
        }
      >
        {loading ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : !matrix ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            {error ?? "Couldn't load the roles."}
          </p>
        ) : (
          <div className="space-y-4">
            <label className="relative block max-w-md">
              <span className="sr-only">Find a permission</span>
              <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a permission: rates, Slack, delete…"
                className="app-input pl-9 text-base sm:text-sm"
              />
            </label>

            <div className="overflow-x-auto rounded-[12px] border border-[var(--border-1)] bg-[var(--surface-0)] lg:overflow-visible">
              <div className="min-w-[640px]">
                {/* Role columns: one line each, in the house's small caps, and stuck to the top
                    of the table while it scrolls. Super Admin is locked: a padlock, not a second line. */}
                <div className={cn(GRID, "sticky top-0 z-10 border-b border-[var(--border-1)] bg-[var(--surface-0)] px-4 py-3")}>
                  <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]">Permission</span>
                  {COLUMNS.map((r) => (
                    <span
                      key={r.id}
                      className="inline-flex items-center justify-center gap-1 whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-2)]"
                      title={r.configurable ? undefined : "Super Admins always have everything"}
                    >
                      {!r.configurable ? <LockClosedIcon aria-hidden className="h-3 w-3 text-[var(--text-4)]" /> : null}
                      {r.label}
                      {!r.configurable ? <span className="sr-only"> (always everything)</span> : null}
                    </span>
                  ))}
                </div>

                {groups.length === 0 ? (
                  <p className="px-4 py-6 text-sm text-[var(--text-3)]">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>
                ) : (
                  groups.map((group) => (
                    <ProductGroup
                      key={group.product}
                      product={group.product}
                      permissions={group.permissions}
                      shown={group.shown}
                      matrix={matrix}
                      onToggle={toggle}
                      // A search opens every group it found something in.
                      open={q ? true : open.has(group.product)}
                      onToggleOpen={() => toggleOpen(group.product)}
                    />
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </SettingsCard>

      <SettingsCard title="Not set here" description="Fixed by role, or given to one person at a time, so there's nothing to tick above.">
        <dl className="divide-y divide-[var(--border-2)]">
          {FIXED_RULES.map((r) => (
            <div key={r.what} className="grid gap-1 py-2.5 first:pt-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
              <dt className="text-sm text-[var(--text-1)]">{r.what}</dt>
              <dd className="text-sm text-[var(--text-3)]">{r.who}</dd>
            </div>
          ))}
        </dl>
      </SettingsCard>

      {/* Save bar: sticks above the Desk dock while there are changes to save. */}
      {dirty ? (
        <div className="sticky bottom-14 z-20 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-3 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)]">
          <p className="text-sm text-[var(--text-2)]">
            Unsaved changes. Everyone&rsquo;s access updates within five minutes of saving.
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => initial && setMatrix(initial)} disabled={saving}>
              Discard
            </Button>
            <Button type="button" variant="primary" onClick={save} loading={saving}>
              Save
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        open={confirmRestore}
        onClose={() => setConfirmRestore(false)}
        title="Restore the default roles?"
        panelClassName="w-full max-w-md"
      >
        <div className="px-5 py-4 text-sm text-[var(--text-2)]">
          Every role goes back to Foundry&rsquo;s defaults. Nothing changes for anyone until you save.
        </div>
        <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
          <Button type="button" variant="secondary" onClick={() => setConfirmRestore(false)}>
            Cancel
          </Button>
          <Button type="button" variant="primary" onClick={restoreDefaults}>
            Restore defaults
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** One product: a header row (name, and how many of its permissions each role has) and, when
 *  open, its permission rows under the role columns, sub-rows indented under the module. The
 *  groups share one table, divided by their headers, rather than each floating in its own box. */
function ProductGroup({
  product,
  permissions,
  shown,
  matrix,
  onToggle,
  open,
  onToggleOpen,
}: {
  product: string;
  permissions: readonly PermissionDef[];
  /** The rows a search left; all of them otherwise. */
  shown: readonly PermissionDef[];
  matrix: RoleMatrix;
  onToggle: (role: ConfigurableRoleId, id: string) => void;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const total = permissions.length;
  const count = (role: ConfigurableRoleId) => permissions.filter((p) => matrix[role].includes(p.id)).length;
  const group = { permissions };

  return (
    <div className="border-b border-[var(--border-1)] last:border-b-0">
      <button
        type="button"
        onClick={onToggleOpen}
        className={cn(GRID, "w-full bg-[var(--surface-1)] px-4 py-2.5 text-left transition hover:bg-[var(--surface-2)]")}
        aria-expanded={open}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRightIcon className={cn("h-4 w-4 shrink-0 text-[var(--text-4)] transition-transform", open && "rotate-90")} />
          <span className="truncate text-sm font-semibold text-[var(--text-1)]">{product}</span>
          <span className="shrink-0 text-[12px] text-[var(--text-4)]">
            {total} {total === 1 ? "permission" : "permissions"}
          </span>
        </span>
        <span className="text-center font-mono text-[12px] tabular-nums text-[var(--text-4)]">
          {total}/{total}
        </span>
        {CONFIGURABLE.map((role) => {
          const n = count(role);
          return (
            <span
              key={role}
              className={cn(
                "text-center font-mono text-[12px] tabular-nums",
                n === 0 ? "text-[var(--text-4)]" : n === total ? "font-medium text-[var(--brand-700)]" : "text-[var(--text-2)]",
              )}
            >
              {n}/{total}
            </span>
          );
        })}
      </button>

      {open ? (
        <div className="divide-y divide-[var(--border-2)]">
          {shown.map((perm) => {
            const sub = isSubRow(perm, group);
            return (
              <div key={perm.id} className={cn(GRID, "px-4 py-3")}>
                <div className={cn("min-w-0 pr-2", sub && "pl-6")}>
                  <PermissionLabel perm={perm} />
                </div>
                {/* Super Admin: always on, locked. */}
                <div className="flex items-center justify-center">
                  <CheckIcon className="h-4 w-4 text-[var(--text-4)]" aria-label="Always on" />
                </div>
                {CONFIGURABLE.map((role) => {
                  const checked = matrix[role].includes(perm.id);
                  // A sub-permission does nothing without its module, so it can't be ticked while
                  // the module is off: a dash says so, with the reason on hover. A box already
                  // ticked stays usable, so an old grant can still be taken away.
                  const blocked = needsParent(perm.id, matrix[role], checked);
                  const needs = blocked ? parentLabel(perm.id) : null;
                  return (
                    <div key={role} className="flex items-center justify-center">
                      {blocked ? (
                        <span
                          className="text-[var(--text-4)]"
                          title={needs ? `Turn on ${needs} for ${ROLE_LABEL.get(role) ?? role} first` : undefined}
                          aria-label={`${ROLE_LABEL.get(role) ?? role}: ${perm.label}, needs ${needs ?? "its module"} first`}
                        >
                          –
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          className="app-checkbox cursor-pointer"
                          checked={checked}
                          onChange={() => onToggle(role, perm.id)}
                          aria-label={`${ROLE_LABEL.get(role) ?? role}: ${perm.label}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
