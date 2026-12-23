"use client";

/**
 * One member's access: their role, their clients, and any permissions changed from what
 * the role gives. Everything here saves together with the one Save button.
 *
 * Per-person changes are stored as overrides on top of the role (grant / revoke), so the
 * role matrix stays the default and this dialog only records the differences.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { ChevronRightIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { PermissionLabel } from "@/components/settings/permission-label";
import { isSubRow, needsParent, parentLabel, START_FROM_PRESETS } from "@/components/settings/team/permission-groups";
import type { ManagedMember } from "@/components/settings/team/user-management-table";
import { cn } from "@/lib/format";
import { useClientList } from "@/hooks/use-proposals";
import { getRolePermissions, listMemberClients, setMemberClients } from "@/lib/api";
import {
  ALL_PERMISSION_IDS,
  PERMISSION_CATALOG,
  canManageRole,
  isSuperAdmin,
  type ConfigurableRoleId,
  type RoleMatrix,
} from "@/types/auth";
import { useWorkspaceRoles } from "@/hooks/use-workspace-roles";
import { isBuiltInRoleId, memberRoleKey } from "@/lib/roles";

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

export function MemberAccessModal({
  member,
  actorRole,
  avatar,
  onClose,
  onSaved,
}: {
  member: ManagedMember;
  actorRole: string;
  avatar: React.ReactNode;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { data: session } = useSession();
  const toast = useToast();
  const isSelf = member.user.email === session?.user?.email;
  const name = member.user.name ?? member.user.email;

  // A role KEY: a built-in id, or one of the business's own roles (§379).
  const memberKey = memberRoleKey(member.role, member.customRole);
  const [role, setRole] = useState<string>(memberKey);
  const { roles, labelFor, assignableBy } = useWorkspaceRoles();
  // The member's effective (resolved) permission set: what they can actually do.
  const [effective, setEffective] = useState<Set<string>>(() => new Set(member.permissions ?? []));
  const [matrix, setMatrix] = useState<RoleMatrix | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appliedPreset, setAppliedPreset] = useState<string | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  const isSuper = isSuperAdmin(role);
  // Roles this actor may assign (never above their own). The current role is always
  // listed so the select never shows a value it doesn't contain.
  const assignableRoles = assignableBy(actorRole);
  const presets = START_FROM_PRESETS.filter((p) => canManageRole(actorRole, p.role));

  useEffect(() => {
    let cancelled = false;
    getRolePermissions()
      .then(({ matrix }) => {
        if (!cancelled) setMatrix(matrix);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load the role defaults. Close and try again.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** The permissions a role grants by default (Super Admin = everything). */
  const roleDefault = useCallback(
    (r: string): Set<string> => {
      if (r === "SUPER_ADMIN") return new Set(ALL_PERMISSION_IDS);
      if (isBuiltInRoleId(r)) return new Set(matrix ? matrix[r as ConfigurableRoleId] : []);
      // One of the business's own roles: its own list, not its level's matrix row.
      return new Set(roles.find((x) => x.key === r)?.permissions ?? []);
    },
    [matrix, roles],
  );

  // Client assignments: only used when "Every client" is off.
  const clientsQuery = useClientList();
  const workspaceClients = useMemo(() => clientsQuery.data?.clients ?? [], [clientsQuery.data]);
  const [clientIds, setClientIds] = useState<Set<string>>(new Set());
  const [initialClientIds, setInitialClientIds] = useState<Set<string>>(new Set());
  const [clientsLoaded, setClientsLoaded] = useState(false);
  // Their clients could not be read. Saving then would replace the real list with an empty one (§469).
  const [clientsFailed, setClientsFailed] = useState(false);
  const [clientQuery, setClientQuery] = useState("");
  const restrictedToClients = !isSuper && !effective.has("seeAllClients");

  useEffect(() => {
    let cancelled = false;
    listMemberClients(member.id)
      .then((rows) => {
        if (!cancelled) {
          const ids = new Set(rows.map((r) => r.clientId));
          setClientIds(ids);
          setInitialClientIds(ids);
          setClientsLoaded(true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setClientsFailed(true);
        setClientsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [member.id]);

  const visibleClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    return q ? workspaceClients.filter((c) => c.name.toLowerCase().includes(q)) : workspaceClients;
  }, [workspaceClients, clientQuery]);

  function toggleClient(id: string) {
    setClientIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function setVisibleClients(on: boolean) {
    setClientIds((prev) => {
      const next = new Set(prev);
      for (const c of visibleClients) {
        if (on) next.add(c.id);
        else next.delete(c.id);
      }
      return next;
    });
  }

  function togglePermission(id: string) {
    if (isSuper) return; // Super Admin always has everything.
    setEffective((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Changing the role resets the ticks to that role's defaults (a clean slate); the
  // admin can then change individual permissions as overrides.
  function changeRole(next: string) {
    setRole(next);
    setAppliedPreset(null);
    setEffective(next === "SUPER_ADMIN" ? new Set(ALL_PERMISSION_IDS) : roleDefault(next));
  }

  function applyPreset(presetId: string) {
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return;
    setRole(preset.role);
    setEffective(new Set(preset.permissions));
    setAppliedPreset(preset.label);
  }

  const dirty =
    role !== memberKey ||
    !sameSet(effective, new Set(member.permissions ?? [])) ||
    (restrictedToClients && !sameSet(clientIds, initialClientIds));

  function requestClose() {
    if (saving) return;
    if (dirty && !confirmingDiscard) {
      setConfirmingDiscard(true);
      return;
    }
    onClose();
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // Overrides = the difference between the chosen set and the role's defaults.
      const base = roleDefault(role);
      const overrides = isSuper
        ? { grant: [], revoke: [] }
        : {
            grant: [...effective].filter((id) => !base.has(id)),
            revoke: [...base].filter((id) => !effective.has(id)),
          };

      const res = await fetch(`/api/team/members/${member.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, permissionOverrides: overrides }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `Save failed (${res.status})`);
      }
      if (restrictedToClients && !clientsFailed && !sameSet(clientIds, initialClientIds)) {
        await setMemberClients(member.id, Array.from(clientIds));
      }
      toast.success(`Saved ${name}'s access`);
      await onSaved();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed";
      setError(message);
      toast.error("Couldn't save access", message);
    } finally {
      setSaving(false);
    }
  }

  const base = roleDefault(role);
  const isChanged = (id: string) => !isSuper && effective.has(id) !== base.has(id);
  const changeCount = isSuper ? 0 : ALL_PERMISSION_IDS.filter(isChanged).length;
  const roleOptions = assignableRoles.some((r) => r.key === role)
    ? assignableRoles
    : [{ key: role, label: labelFor(member.role, member.customRole), level: member.role, builtIn: !member.customRole }, ...assignableRoles];

  return (
    <Modal
      open
      onClose={requestClose}
      labelledById="member-access-title"
      panelClassName="app-dialog-fixed w-full max-w-3xl"
    >
      {/* Header */}
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border-2)] px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          {avatar}
          <div className="min-w-0">
            <h2 id="member-access-title" className="truncate text-base font-semibold text-[var(--text-1)]">
              {name}&rsquo;s access
            </h2>
            <p className="truncate text-xs text-[var(--text-4)]" title={member.user.email}>
              {member.user.email}
            </p>
          </div>
        </div>
        <Button type="button" variant="tertiary" size="icon-sm" onClick={requestClose} aria-label="Close">
          <XMarkIcon className="h-4 w-4" />
        </Button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {/* Role, and where to start from */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="member-access-role" className="app-field-label mb-1.5">
              Role
            </label>
            <select
              id="member-access-role"
              className="app-select w-full text-base sm:text-sm"
              value={role}
              onChange={(e) => changeRole(e.target.value)}
              disabled={saving}
            >
              {roleOptions.map((r) => (
                <option key={r.key} value={r.key} disabled={!canManageRole(actorRole, r.level)}>
                  {r.label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-[var(--text-4)]">
              {roles.find((r) => r.key === role)?.description || labelFor(role, role)}
            </p>
          </div>
          {presets.length > 0 ? (
            <div>
              <label htmlFor="member-access-preset" className="app-field-label mb-1.5">
                Start from
              </label>
              <select
                id="member-access-preset"
                className="app-select w-full text-base sm:text-sm"
                value=""
                onChange={(e) => applyPreset(e.target.value)}
                disabled={saving}
              >
                <option value="">Choose a setup…</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-[var(--text-4)]">
                {appliedPreset
                  ? `${appliedPreset} applied. Check the permissions below, then save.`
                  : "Sets the role and permissions for a common setup."}
              </p>
            </div>
          ) : null}
        </div>

        {/* Assigned clients: only when "Every client" is off */}
        {restrictedToClients ? (
          <section aria-labelledby="member-access-clients">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-2)] pb-2">
              <h3 id="member-access-clients" className="text-sm font-semibold text-[var(--text-1)]">
                Clients
              </h3>
              <span className="text-xs text-[var(--text-4)]">
                {clientIds.size} selected
              </span>
            </div>
            <p className="mt-2 text-xs text-[var(--text-4)]">
              They only see these clients in Portal and on the task board.
            </p>
            {clientsQuery.isPending || !clientsLoaded ? (
              <p className="mt-3 text-xs text-[var(--text-4)]">Loading clients…</p>
            ) : clientsFailed ? (
              <p className="mt-3 text-xs text-[var(--danger-500)]">Couldn&apos;t load their clients, so they won&apos;t be changed. Close and try again.</p>
            ) : workspaceClients.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--text-4)]">No clients yet.</p>
            ) : (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
                    <input
                      type="search"
                      value={clientQuery}
                      onChange={(e) => setClientQuery(e.target.value)}
                      placeholder="Search clients"
                      aria-label="Search clients"
                      className="app-input pl-9 text-base sm:text-sm"
                    />
                  </div>
                  <Button type="button" variant="tertiary" size="xs" onClick={() => setVisibleClients(true)}>
                    All
                  </Button>
                  <Button type="button" variant="tertiary" size="xs" onClick={() => setVisibleClients(false)}>
                    None
                  </Button>
                </div>
                <div className="mt-2 max-h-56 divide-y divide-[var(--border-3)] overflow-y-auto border-y border-[var(--border-3)]">
                  {visibleClients.length === 0 ? (
                    <p className="py-3 text-xs text-[var(--text-4)]">No clients match.</p>
                  ) : (
                    visibleClients.map((c) => (
                      <label key={c.id} className="flex cursor-pointer items-center gap-2.5 py-2 text-sm">
                        <input
                          type="checkbox"
                          className="app-checkbox shrink-0"
                          checked={clientIds.has(c.id)}
                          onChange={() => toggleClient(c.id)}
                        />
                        <span className="min-w-0 truncate text-[var(--text-1)]" title={c.name}>
                          {c.name}
                        </span>
                      </label>
                    ))
                  )}
                </div>
              </>
            )}
          </section>
        ) : null}

        {/* Permissions */}
        <section aria-labelledby="member-access-perms">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-2)] pb-2">
            <h3 id="member-access-perms" className="text-sm font-semibold text-[var(--text-1)]">
              Permissions
            </h3>
            {!isSuper ? (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-3)]">
                <input
                  type="checkbox"
                  className="app-checkbox"
                  checked={onlyChanges}
                  onChange={(e) => setOnlyChanges(e.target.checked)}
                />
                Only show changes from the role{changeCount > 0 ? ` (${changeCount})` : ""}
              </label>
            ) : null}
          </div>

          {isSuper ? (
            <p className="mt-3 text-sm text-[var(--text-3)]">Super Admins have every permission. There&rsquo;s nothing to set.</p>
          ) : !matrix ? (
            <p className="mt-3 text-xs text-[var(--text-4)]">Loading role defaults…</p>
          ) : (
            <PermissionGroups
              effective={effective}
              isChanged={isChanged}
              onlyChanges={onlyChanges}
              onToggle={togglePermission}
              disabled={saving}
            />
          )}
        </section>

        {!isSelf ? (
          <p className="text-xs text-[var(--text-4)]">
            To take {name} out of Foundry, use Archive in the menu on their row.
          </p>
        ) : null}
      </div>

      {/* Footer */}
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
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={save}
              loading={saving}
              disabled={(!matrix && !isSuper) || !dirty}
            >
              Save
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}

/** The catalog as collapsible product groups, each headed "n of m". */
function PermissionGroups({
  effective,
  isChanged,
  onlyChanges,
  onToggle,
  disabled,
}: {
  effective: Set<string>;
  isChanged: (id: string) => boolean;
  onlyChanges: boolean;
  onToggle: (id: string) => void;
  disabled: boolean;
}) {
  // Groups with a change from the role start open: those are the ones to look at.
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(PERMISSION_CATALOG.filter((g) => g.permissions.some((p) => isChanged(p.id))).map((g) => g.product)),
  );
  const toggleOpen = (product: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(product)) next.delete(product);
      else next.add(product);
      return next;
    });

  const groups = PERMISSION_CATALOG.map((g) => ({
    group: g,
    rows: onlyChanges ? g.permissions.filter((p) => isChanged(p.id)) : g.permissions,
  })).filter((g) => g.rows.length > 0);

  if (groups.length === 0) {
    return <p className="mt-3 text-sm text-[var(--text-3)]">No changes from the role. They have exactly what it gives.</p>;
  }

  return (
    <div className="divide-y divide-[var(--border-3)]">
      {groups.map(({ group, rows }) => {
        // With the filter on, every group shown is open: it's already a short list.
        const isOpen = onlyChanges || open.has(group.product);
        const granted = group.permissions.filter((p) => effective.has(p.id)).length;
        const changed = group.permissions.filter((p) => isChanged(p.id)).length;
        return (
          <div key={group.product}>
            <button
              type="button"
              onClick={() => toggleOpen(group.product)}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-2 py-2.5 text-left"
            >
              <ChevronRightIcon
                className={cn("h-4 w-4 shrink-0 text-[var(--text-4)] transition-transform", isOpen && "rotate-90")}
              />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text-1)]">{group.product}</span>
              {changed > 0 ? (
                <span className="shrink-0 text-xs text-[var(--brand-700)]">{changed} changed</span>
              ) : null}
              <span className="shrink-0 text-xs tabular-nums text-[var(--text-4)]">
                {granted} of {group.permissions.length}
              </span>
            </button>
            {isOpen ? (
              <div className="pb-2">
                {rows.map((perm) => {
                  const checked = effective.has(perm.id);
                  const blocked = needsParent(perm.id, effective, checked);
                  const needs = blocked ? parentLabel(perm.id) : null;
                  const changedRow = isChanged(perm.id);
                  return (
                    <label
                      key={perm.id}
                      title={needs ? `Turn on ${needs} first` : undefined}
                      className={cn(
                        "flex items-start gap-2.5 py-2 pr-1",
                        isSubRow(perm, group) ? "pl-11" : "pl-6",
                        blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="app-checkbox mt-0.5 shrink-0"
                        checked={checked}
                        onChange={() => onToggle(perm.id)}
                        disabled={disabled || blocked}
                      />
                      <PermissionLabel
                        perm={perm}
                        note={
                          changedRow ? (
                            <span className="text-[11px] font-medium text-[var(--brand-700)]">
                              {checked ? "Added" : "Removed"}
                            </span>
                          ) : null
                        }
                      />
                    </label>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
