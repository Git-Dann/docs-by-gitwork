"use client";

// Roles & Permissions matrix editor — Super Admin only (gated by the section page
// and the /api/roles/permissions route). Defines what each configurable role
// (Admin / Staff / Developer) can do across every product. Super Admin is shown as
// a locked, all-on column for clarity; it always has everything. Saving recomputes
// every member's effective permissions server-side.

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckIcon, ChevronRightIcon, LockClosedIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { isSubRow, needsParent, parentLabel } from "@/components/settings/team/permission-groups";
import { cn } from "@/lib/format";
import { getRolePermissions, updateRolePermissions } from "@/lib/api";
import {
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
const GRID = "grid grid-cols-[minmax(0,1fr)_repeat(4,96px)] items-center gap-x-2";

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

  return (
    <div className="proposal-form-theme space-y-6">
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
          <div className="overflow-x-auto">
            <div className="min-w-[640px]">
              {/* Role-column header: one line each, in the house's small caps, lined up with the
                  groups below (same 1px border box, transparent). Super Admin is locked: always
                  everything, said by a padlock and its tooltip rather than a second line. */}
              <div className={cn(GRID, "border border-transparent px-3 pb-2")}>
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

              {/* Collapsible product groups */}
              <div className="mt-2 space-y-2">
                {PERMISSION_CATALOG.map((group) => (
                  <ProductGroup
                    key={group.product}
                    product={group.product}
                    permissions={group.permissions}
                    matrix={matrix}
                    onToggle={toggle}
                    open={open.has(group.product)}
                    onToggleOpen={() => toggleOpen(group.product)}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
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

/** One collapsible product: a header (name + "granted/total" per role) and, when open,
 *  the permission rows aligned under the role columns, sub-rows indented under the module. */
function ProductGroup({
  product,
  permissions,
  matrix,
  onToggle,
  open,
  onToggleOpen,
}: {
  product: string;
  permissions: readonly PermissionDef[];
  matrix: RoleMatrix;
  onToggle: (role: ConfigurableRoleId, id: string) => void;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const total = permissions.length;
  const count = (role: ConfigurableRoleId) => permissions.filter((p) => matrix[role].includes(p.id)).length;
  const group = { permissions };

  return (
    <div className="overflow-hidden rounded-[10px] border border-[var(--border-2)]">
      {/* Header — click to expand. Counts sit under each role column. */}
      <button
        type="button"
        onClick={onToggleOpen}
        className={cn(GRID, "w-full bg-[var(--surface-1)] px-3 py-2.5 text-left transition hover:bg-[var(--surface-2)]")}
        aria-expanded={open}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRightIcon
            className={cn("h-4 w-4 shrink-0 text-[var(--text-4)] transition-transform", open && "rotate-90")}
          />
          <span className="truncate text-sm font-semibold text-[var(--text-1)]">{product}</span>
        </span>
        <span className="text-center text-xs tabular-nums text-[var(--text-4)]">
          {total}/{total}
        </span>
        {CONFIGURABLE.map((role) => {
          const n = count(role);
          return (
            <span
              key={role}
              className={cn(
                "text-center text-xs tabular-nums",
                n === 0 ? "text-[var(--text-4)]" : "font-medium text-[var(--brand-700)]",
              )}
            >
              {n}/{total}
            </span>
          );
        })}
      </button>

      {open ? (
        <div className="divide-y divide-[var(--border-3)] border-t border-[var(--border-2)]">
          {permissions.map((perm) => {
            const sub = isSubRow(perm, group);
            return (
              <div key={perm.id} className={cn(GRID, "px-3 py-2.5")}>
                <div className={cn("min-w-0 pr-2", sub && "pl-6")}>
                  <PermissionLabel perm={perm} />
                </div>
                {/* Super Admin — always on, locked. */}
                <div className="flex items-center justify-center">
                  <CheckIcon className="h-4 w-4 text-[var(--text-4)]" aria-label="Always on" />
                </div>
                {CONFIGURABLE.map((role) => {
                  const checked = matrix[role].includes(perm.id);
                  // A sub-permission does nothing without its module, so it can't be
                  // ticked while the module is off. A box already ticked stays usable,
                  // so an old grant can still be taken away. Nothing is changed for you.
                  const blocked = needsParent(perm.id, matrix[role], checked);
                  const needs = blocked ? parentLabel(perm.id) : null;
                  return (
                    <div
                      key={role}
                      className="flex items-center justify-center"
                      title={needs ? `Turn on ${needs} for ${ROLE_LABEL.get(role) ?? role} first` : undefined}
                    >
                      <input
                        type="checkbox"
                        className={cn("app-checkbox", blocked ? "cursor-not-allowed opacity-40" : "cursor-pointer")}
                        checked={checked}
                        disabled={blocked}
                        onChange={() => onToggle(role, perm.id)}
                        aria-label={`${ROLE_LABEL.get(role) ?? role}: ${perm.label}`}
                      />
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
