"use client";

// Settings → People & access → Roles: Super Admin only (gated by the page and by every /api/roles
// route). Since §383 each role's row is where it's managed: Access, Dashboard, Edit. The page opens
// on those rows; the side-by-side table and the fixed rules are there on request.
//
//  • The roles themselves (§379): rename any role, describe it, add the business's own roles
//    and archive them. A built-in role keeps its stored id (STAFF stays STAFF when it's called
//    "HR"), so renaming never changes anyone's access.
//  • What each role can do: its Access dialog, or one column per role in the table, where
//    Super Admin is a locked, all-on column. Built-in roles save to the matrix
//    (/api/roles/permissions); a custom role saves to itself (/api/roles/[key]). Saving
//    recomputes everyone's access server-side.
//  • Who HR looks after (§380): employees and directors, or everyone, one line under the roles.
//  • Each role's HQ dashboard (§381): Dashboard on its row.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArchiveBoxIcon,
  ArrowRightIcon,
  ArrowUturnLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { HrCoverageControl } from "@/components/settings/hr-coverage-control";
import { RoleAccessDialog } from "@/components/settings/role-access-dialog";
import { RoleDashboardDialog } from "@/components/settings/role-dashboard-dialog";
import { isSubRow, needsParent, parentLabel } from "@/components/settings/team/permission-groups";
import { cn } from "@/lib/format";
import {
  createWorkspaceRole,
  getRolePermissions,
  updateRolePermissions,
  updateWorkspaceRole,
  type WorkspaceRoleRow,
} from "@/lib/api";
import { WORKSPACE_ROLES_KEY, useWorkspaceRoles } from "@/hooks/use-workspace-roles";
import { ROLE_DESCRIPTION_MAX, ROLE_LABEL_MAX, ROLE_LEVELS, type RoleLevel } from "@/lib/roles";
import {
  ALL_PERMISSION_IDS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  PER_PERSON_PERMISSION_IDS,
  type ConfigurableRoleId,
  type PermissionDef,
  type RoleMatrix,
} from "@/types/auth";
import { PermissionLabel } from "@/components/settings/permission-label";

// The matrix's built-in columns. Super Admin always has everything (shown locked), and the
// built-in Guest role gets nothing by role: each guest is granted access per person on Members.
const MATRIX_ROLES: ConfigurableRoleId[] = ["ADMIN", "STAFF", "DEVELOPER"];

// What the roles can't change, said once at the bottom so the page is the whole picture: these
// are fixed by role or given per person, so they have no box to tick (§289).
const FIXED_RULES: { what: string; who: string }[] = [
  { what: "Starters: open, copy and download", who: "Everyone inside the business" },
  { what: "My work, and reading the Handbook", who: "Everyone inside the business" },
  { what: "Editing the Handbook", who: "Admins and Super Admins" },
  { what: "Analytics, the Curator, DevSignal's scoring", who: "Super Admins" },
  { what: "This page, Features and Labs", who: "Super Admins" },
  { what: "The Platform console", who: "Platform admins only" },
  { what: "HR records, personal details, expenses", who: "Given to one person at a time, on Members" },
  { what: "Guests", who: "Start with nothing; switch on what each one needs, on Members" },
];

/** What each level means, in words, for the "Ranks like" choice on a new role. */
const LEVEL_HINT: Record<RoleLevel, string> = {
  ADMIN: "Can manage people below Admin. Only a Super Admin can give or take it.",
  STAFF: "Inside the business. Admins can give it.",
  DEVELOPER: "Inside the business, with the task-focused dashboard. Admins can give it.",
  GUEST: "Outside the business: signs in with a password, sees only what you switch on.",
};

interface Column {
  key: string;
  label: string;
  locked: boolean;
  builtIn: boolean;
}

function matches(perm: PermissionDef, product: string, q: string): boolean {
  if (!q) return true;
  const hay = `${product} ${perm.label} ${perm.description}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function RolesSection() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const rolesQuery = useWorkspaceRoles();
  const roles = rolesQuery.roles;
  const [matrix, setMatrix] = useState<RoleMatrix | null>(null);
  const [initial, setInitial] = useState<RoleMatrix | null>(null);
  // A custom role's permissions as edited here, keyed by its key. Seeded from the server.
  const [custom, setCustom] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [editing, setEditing] = useState<WorkspaceRoleRow | "new" | null>(null);
  // The role whose HQ dashboard is being arranged (§381).
  const [dashboardFor, setDashboardFor] = useState<WorkspaceRoleRow | null>(null);
  // The role whose access is open in its own dialog (§383).
  const [accessFor, setAccessFor] = useState<WorkspaceRoleRow | null>(null);
  // The side-by-side table and the fixed rules open on request (§383).
  const [showTable, setShowTable] = useState(false);
  const [showFixed, setShowFixed] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // The table opens with its groups closed: each header already compares the roles, "n/m".
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const allOpen = open.size === PERMISSION_CATALOG.length;
  const toggleOpen = (product: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(product)) next.delete(product);
      else next.add(product);
      return next;
    });
  const toggleAll = () => setOpen(allOpen ? new Set() : new Set(PERMISSION_CATALOG.map((g) => g.product)));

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

  const activeCustom = useMemo(() => roles.filter((r) => !r.builtIn && !r.archived), [roles]);
  const archivedCustom = useMemo(() => roles.filter((r) => !r.builtIn && r.archived), [roles]);
  const savedCustom = useMemo(
    () => Object.fromEntries(activeCustom.map((r) => [r.key, r.permissions ?? []])) as Record<string, string[]>,
    [activeCustom],
  );
  // Whenever the server's list changes (a save, a new role), start the columns from it.
  useEffect(() => setCustom(savedCustom), [savedCustom]);

  const labelOf = (key: string) => roles.find((r) => r.key === key)?.label ?? key;
  const columns: Column[] = [
    { key: "SUPER_ADMIN", label: labelOf("SUPER_ADMIN"), locked: true, builtIn: true },
    ...MATRIX_ROLES.map((id) => ({ key: id, label: labelOf(id), locked: false, builtIn: true })),
    ...activeCustom.map((r) => ({ key: r.key, label: r.label, locked: false, builtIn: false })),
  ];
  const editable = columns.filter((c) => !c.locked);
  const permsOf = (key: string): string[] =>
    (MATRIX_ROLES as string[]).includes(key) ? (matrix?.[key as ConfigurableRoleId] ?? []) : (custom[key] ?? []);

  const matrixDirty = !!matrix && !!initial && MATRIX_ROLES.some((r) => !sameList(matrix[r], initial[r]));
  const customDirtyKeys = activeCustom.filter((r) => !sameList(custom[r.key] ?? [], savedCustom[r.key] ?? [])).map((r) => r.key);
  const dirty = matrixDirty || customDirtyKeys.length > 0;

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

  function toggle(key: string, id: string) {
    const flip = (list: string[]) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
    if ((MATRIX_ROLES as string[]).includes(key)) {
      setMatrix((prev) => (prev ? { ...prev, [key]: flip(prev[key as ConfigurableRoleId]) } : prev));
    } else {
      setCustom((prev) => ({ ...prev, [key]: flip(prev[key] ?? []) }));
    }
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

  const refreshRoles = () => queryClient.invalidateQueries({ queryKey: WORKSPACE_ROLES_KEY });

  async function save() {
    if (!matrix) return;
    setSaving(true);
    setError(null);
    try {
      if (matrixDirty) {
        const { matrix: saved } = await updateRolePermissions(matrix);
        setMatrix(saved);
        setInitial(saved);
      }
      for (const key of customDirtyKeys) {
        await updateWorkspaceRole(key, { permissions: custom[key] ?? [] });
      }
      await refreshRoles();
      toast.success("Roles saved", "Everyone's access updates within five minutes.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed";
      setError(message);
      toast.error("Couldn't save the roles", message);
    } finally {
      setSaving(false);
    }
  }

  async function restoreRole(role: WorkspaceRoleRow) {
    try {
      await updateWorkspaceRole(role.key, { archived: false });
      await refreshRoles();
      toast.success(`${role.label} is back`);
    } catch (err) {
      toast.error(`Couldn't restore ${role.label}`, err instanceof Error ? err.message : undefined);
    }
  }

  /** Saves one role from its Access dialog, leaving any other role's unsaved table edits alone. */
  async function saveAccess(role: WorkspaceRoleRow, permissions: string[]) {
    if (role.builtIn) {
      if (!initial) throw new Error("The roles haven't loaded yet");
      const key = role.key as ConfigurableRoleId;
      const { matrix: saved } = await updateRolePermissions({ ...initial, [key]: permissions });
      setInitial(saved);
      setMatrix((prev) => (prev ? { ...prev, [key]: saved[key] } : saved));
    } else {
      await updateWorkspaceRole(role.key, { permissions });
    }
    await refreshRoles();
    setAccessFor(null);
    toast.success(`${role.label} saved`, "Everyone with it updates within five minutes.");
  }

  const total = ALL_PERMISSION_IDS.length;
  const onCount = (key: string) => permsOf(key).filter((id) => ALL_PERMISSION_IDS.includes(id)).length;
  const groups = PERMISSION_CATALOG.map((g) => ({ ...g, shown: g.permissions.filter((p) => matches(p, g.product, q)) })).filter(
    (g) => g.shown.length > 0,
  );
  // One column per role: the template and the scroll width grow with the roles a business adds.
  const gridStyle = { gridTemplateColumns: `minmax(0,1fr) repeat(${columns.length}, 92px)` };
  const tableMinWidth = 260 + columns.length * 100;
  // The cards: every role but the built-in Guest, which is set per person.
  const cards = roles.filter((r) => !r.archived && r.key !== "GUEST");

  return (
    <div className="proposal-form-theme space-y-8">
      <SettingsCard
        title="Roles"
        description="Each role's access, the dashboard it starts on, and its name."
        right={
          <Button type="button" variant="secondary" size="xs" onClick={() => setEditing("new")}>
            <PlusIcon aria-hidden className="h-3.5 w-3.5" />
            Add a role
          </Button>
        }
      >
        <ul aria-label="Roles" className="divide-y divide-[var(--border-2)]">
          {cards.map((r) => {
            const locked = r.key === "SUPER_ADMIN";
            const people = r.members ?? 0;
            const facts = [
              locked ? "Everything" : matrix || !r.builtIn ? `${onCount(r.key)} of ${total} on` : null,
              `${people} ${people === 1 ? "person" : "people"}`,
              !r.builtIn ? `ranks like ${labelOf(r.level)}` : null,
              r.defaultLabel ? `was ${r.defaultLabel}` : null,
              rolesQuery.dashboards[r.key] ? "own dashboard" : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li
                key={r.key}
                data-role-row={r.key}
                className="flex flex-col gap-2 py-3 first:pt-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[var(--text-1)]">
                      <span className="truncate">{r.label}</span>
                      {locked ? <LockClosedIcon aria-label="Always has everything" className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" /> : null}
                    </span>
                    <span className="text-xs text-[var(--text-4)]">{facts}</span>
                  </p>
                  {r.description ? (
                    <p className="mt-0.5 line-clamp-1 text-[13px] leading-5 text-[var(--text-3)]" title={r.description}>
                      {r.description}
                    </p>
                  ) : null}
                </div>
                <div className="-ml-2 flex shrink-0 items-center gap-1 sm:ml-0">
                  {locked ? null : (
                    <Button
                      type="button"
                      variant="tertiary"
                      size="xs"
                      onClick={() => setAccessFor(r)}
                      disabled={r.builtIn && !matrix}
                      aria-label={`What ${r.label} can do`}
                    >
                      Access
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="tertiary"
                    size="xs"
                    onClick={() => setDashboardFor(r)}
                    aria-label={`${r.label}'s dashboard`}
                  >
                    Dashboard
                  </Button>
                  <Button type="button" variant="tertiary" size="xs" onClick={() => setEditing(r)} aria-label={`Edit ${r.label}`}>
                    Edit
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>

        {archivedCustom.length > 0 ? (
          <div className="mt-4 border-t border-[var(--border-2)] pt-3">
            <p className="text-xs font-medium text-[var(--text-4)]">Archived</p>
            <ul className="mt-1 divide-y divide-[var(--border-2)]">
              {archivedCustom.map((r) => (
                <li key={r.key} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 truncate text-sm text-[var(--text-2)]">{r.label}</span>
                  <Button type="button" variant="tertiary" size="xs" onClick={() => void restoreRole(r)}>
                    <ArrowUturnLeftIcon aria-hidden className="h-3.5 w-3.5" />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Who HR looks after (§380): one line, not a section of its own (§383). */}
        <div className="mt-4 border-t border-[var(--border-2)] pt-4">
          <HrCoverageControl />
        </div>
      </SettingsCard>

      {/* The side-by-side table and the fixed rules, both on request (§383): each role's row is
          where you change it, so the page opens on six lines rather than a 42-row grid. */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1">
          <Disclosure open={showTable} onToggle={() => setShowTable((v) => !v)} controls="roles-compare">
            Compare all roles
          </Disclosure>
          <Disclosure open={showFixed} onToggle={() => setShowFixed((v) => !v)} controls="roles-fixed">
            What roles don&rsquo;t control
          </Disclosure>
        </div>

        {showTable ? (
          <div id="roles-compare" className="space-y-3">
            {loading ? (
              <p className="text-sm text-[var(--text-3)]">Loading…</p>
            ) : !matrix ? (
              <p role="alert" className="text-sm text-[var(--danger-500)]">
                {error ?? "Couldn't load the roles."}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative block min-w-0 flex-1 sm:max-w-md">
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
                  <div className="ml-auto flex items-center gap-1">
                    <Button type="button" variant="tertiary" size="xs" onClick={toggleAll}>
                      {allOpen ? "Collapse all" : "Expand all"}
                    </Button>
                    <Button type="button" variant="tertiary" size="xs" onClick={() => setConfirmRestore(true)}>
                      Restore defaults
                    </Button>
                  </div>
                </div>

                {/* Overflow stays visible on wide screens while the columns fit, so the header can
                    stick to the page; with more roles than that, the table scrolls sideways instead. */}
                <div
                  className={cn(
                    "overflow-x-auto rounded-[12px] border border-[var(--border-1)] bg-[var(--surface-0)]",
                    columns.length <= 5 && "lg:overflow-visible",
                  )}
                >
                  <div style={{ minWidth: tableMinWidth }}>
                    {/* Role columns: one line each, stuck to the top of the table while it scrolls.
                        Super Admin is locked: a padlock, not a second line. */}
                    <div
                      className="sticky top-0 z-10 grid items-center gap-x-2 border-b border-[var(--border-1)] bg-[var(--surface-0)] px-4 py-3"
                      style={gridStyle}
                    >
                      <span className="text-xs font-medium text-[var(--text-4)]">Permission</span>
                      {columns.map((c) => (
                        <span
                          key={c.key}
                          className="inline-flex min-w-0 items-center justify-center gap-1 text-xs font-medium text-[var(--text-2)]"
                          title={c.locked ? `${c.label} always has everything` : c.label}
                        >
                          {c.locked ? <LockClosedIcon aria-hidden className="h-3 w-3 shrink-0 text-[var(--text-4)]" /> : null}
                          <span className="truncate">{c.label}</span>
                          {c.locked ? <span className="sr-only"> (always everything)</span> : null}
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
                          columns={editable}
                          permsOf={permsOf}
                          gridStyle={gridStyle}
                          onToggle={toggle}
                          // A search opens every group it found something in.
                          open={q ? true : open.has(group.product)}
                          onToggleOpen={() => toggleOpen(group.product)}
                        />
                      ))
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : null}

        {showFixed ? (
          <dl id="roles-fixed" className="divide-y divide-[var(--border-2)]">
            {FIXED_RULES.map((r) => (
              <div key={r.what} className="grid gap-1 py-2.5 first:pt-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
                <dt className="text-sm text-[var(--text-1)]">{r.what}</dt>
                <dd className="text-sm text-[var(--text-3)]">{r.who}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>

      {/* Save bar: sticks above the Desk dock while there are changes to save. */}
      {dirty ? (
        <div className="sticky bottom-14 z-20 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-3 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)]">
          <p className="text-sm text-[var(--text-2)]">
            Unsaved changes. Everyone&rsquo;s access updates within five minutes of saving.
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (initial) setMatrix(initial);
                setCustom(savedCustom);
              }}
              disabled={saving}
            >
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
          The built-in roles go back to Foundry&rsquo;s defaults. Your own roles keep theirs. Nothing changes for anyone
          until you save.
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

      {editing ? (
        <RoleDialog
          role={editing === "new" ? null : editing}
          roles={roles}
          permsOf={permsOf}
          onClose={() => setEditing(null)}
          onSaved={async (message) => {
            setEditing(null);
            await refreshRoles();
            toast.success(message);
          }}
          onOpenAccess={
            editing !== "new" && editing.key !== "SUPER_ADMIN" && !(editing.builtIn && !matrix)
              ? () => {
                  const r = editing;
                  setEditing(null);
                  setAccessFor(r);
                }
              : undefined
          }
          onOpenDashboard={
            editing !== "new"
              ? () => {
                  const r = editing;
                  setEditing(null);
                  setDashboardFor(r);
                }
              : undefined
          }
        />
      ) : null}

      {accessFor ? (
        <RoleAccessDialog
          label={accessFor.label}
          builtIn={accessFor.builtIn}
          start={permsOf(accessFor.key)}
          defaults={
            (MATRIX_ROLES as string[]).includes(accessFor.key)
              ? DEFAULT_ROLE_PERMISSIONS[accessFor.key as ConfigurableRoleId]
              : undefined
          }
          onClose={() => setAccessFor(null)}
          onSave={(permissions) => saveAccess(accessFor, permissions)}
        />
      ) : null}

      {dashboardFor ? (
        <RoleDashboardDialog
          role={dashboardFor}
          permissions={permsOf(dashboardFor.key)}
          current={rolesQuery.dashboards[dashboardFor.key] ?? null}
          onClose={() => setDashboardFor(null)}
          onSaved={async (message) => {
            setDashboardFor(null);
            // Your own HQ reads its layout through /api/account.
            await Promise.all([refreshRoles(), queryClient.invalidateQueries({ queryKey: ["account"] })]);
            toast.success(message);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Add a role, or rename / describe / archive one. A built-in role can be renamed but not
 * archived, and an empty name puts Foundry's back. A role's rank is chosen when it's made.
 *
 * Two columns since §389, like Edit client: the role as it stands on the left (its name as you
 * type it, who has it, how much it can do, and a way to its Access and Dashboard), the fields on
 * the right.
 */
function RoleDialog({
  role,
  roles,
  permsOf,
  onClose,
  onSaved,
  onOpenAccess,
  onOpenDashboard,
}: {
  role: WorkspaceRoleRow | null;
  roles: WorkspaceRoleRow[];
  permsOf: (key: string) => string[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  /** Closes this and opens the role's Access; absent where Access can't be changed. */
  onOpenAccess?: () => void;
  onOpenDashboard?: () => void;
}) {
  const creating = role === null;
  const [label, setLabel] = useState(role?.label ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [level, setLevel] = useState<RoleLevel>("STAFF");
  // A new role starts from a copy of an existing one's permissions, or from nothing.
  const [startFrom, setStartFrom] = useState<string>("STAFF");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labelOf = (key: string) => roles.find((r) => r.key === key)?.label ?? key;
  const startOptions = roles.filter((r) => !r.archived && r.key !== "SUPER_ADMIN" && r.key !== "GUEST");
  const members = role?.members ?? 0;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        const permissions = startFrom ? permsOf(startFrom).filter((id) => !PER_PERSON_PERMISSION_IDS.includes(id)) : [];
        await createWorkspaceRole({ label, description, level, permissions });
        await onSaved(`${label.trim()} added. Check its Access, then give it to people on Members.`);
      } else {
        await updateWorkspaceRole(role.key, { label, description });
        await onSaved(`${label.trim() || role.defaultLabel || role.label} saved`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the role");
      setBusy(false);
    }
  }

  async function archive() {
    if (!role) return;
    setBusy(true);
    setError(null);
    try {
      await updateWorkspaceRole(role.key, { archived: true });
      await onSaved(`${role.label} archived`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't archive the role");
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={creating ? "Add a role" : `Edit ${role.label}`}
      panelClassName="flex w-full max-w-3xl flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-2rem)]"
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto sm:flex-row sm:overflow-visible">
          <RoleSummary
            role={role}
            name={label.trim() || role?.defaultLabel || role?.label || "New role"}
            onCount={role ? permsOf(role.key).filter((id) => ALL_PERMISSION_IDS.includes(id)).length : null}
            levelLabel={labelOf(creating ? level : (role?.level ?? "STAFF"))}
            onOpenAccess={onOpenAccess}
            onOpenDashboard={onOpenDashboard}
          />
          <div className="min-w-0 flex-1 space-y-4 px-5 py-5 sm:min-h-[340px] sm:px-7 sm:py-6">
            <div>
              <label htmlFor="role-name" className="app-field-label mb-1.5">
                Name
              </label>
              <input
                id="role-name"
                className="app-input text-base sm:text-sm"
                value={label}
                maxLength={ROLE_LABEL_MAX}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={role?.builtIn ? (role.defaultLabel ?? role.label) : "Staff, Contractor, Client viewer…"}
                autoFocus
              />
              {role?.builtIn ? (
                <p className="mt-1.5 text-xs text-[var(--text-4)]">
                  Leave it empty to go back to &ldquo;{role.defaultLabel ?? role.label}&rdquo;. Renaming changes what it&rsquo;s
                  called, never what anyone can do.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="role-description" className="app-field-label mb-1.5">
                What it&rsquo;s for
              </label>
              <textarea
                id="role-description"
                className="app-input min-h-[72px] text-base sm:text-sm"
                value={description}
                maxLength={ROLE_DESCRIPTION_MAX}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="One line people will see when they pick it"
              />
            </div>
            {creating ? (
              <>
                <div>
                  <label htmlFor="role-level" className="app-field-label mb-1.5">
                    Ranks like
                  </label>
                  <select
                    id="role-level"
                    className="app-select w-full text-base sm:text-sm"
                    value={level}
                    onChange={(e) => setLevel(e.target.value as RoleLevel)}
                  >
                    {ROLE_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {labelOf(l)}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-xs text-[var(--text-4)]">
                    {LEVEL_HINT[level]} Fixed once the role is made.
                  </p>
                </div>
                <div>
                  <label htmlFor="role-start" className="app-field-label mb-1.5">
                    Start with what this role can do
                  </label>
                  <select
                    id="role-start"
                    className="app-select w-full text-base sm:text-sm"
                    value={startFrom}
                    onChange={(e) => setStartFrom(e.target.value)}
                  >
                    {startOptions.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label}
                      </option>
                    ))}
                    <option value="">Nothing: I&rsquo;ll tick it myself</option>
                  </select>
                </div>
              </>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-[var(--danger-500)]">
                {error}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3.5 sm:px-6">
          {role && !role.builtIn ? (
            <Button
              type="button"
              variant="tertiary"
              className="mr-auto"
              onClick={() => void archive()}
              disabled={busy || members > 0}
              title={members > 0 ? `Move the ${members} ${members === 1 ? "person" : "people"} with this role first` : undefined}
            >
              <ArchiveBoxIcon aria-hidden className="h-4 w-4" />
              Archive
            </Button>
          ) : null}
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={creating && !label.trim()}>
            {creating ? "Add role" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The left column of the role dialog: the role as it stands, and where to change the rest. */
function RoleSummary({
  role,
  name,
  onCount,
  levelLabel,
  onOpenAccess,
  onOpenDashboard,
}: {
  role: WorkspaceRoleRow | null;
  name: string;
  onCount: number | null;
  levelLabel: string;
  onOpenAccess?: () => void;
  onOpenDashboard?: () => void;
}) {
  const locked = role?.key === "SUPER_ADMIN";
  const people = role?.members ?? 0;
  const facts: { k: string; v: string }[] = role
    ? [
        { k: "People", v: `${people} ${people === 1 ? "person has" : "people have"} it` },
        { k: "Access", v: locked ? "Everything, always" : onCount === null ? "–" : `${onCount} of ${ALL_PERMISSION_IDS.length} on` },
        ...(!role.builtIn ? [{ k: "Ranks like", v: levelLabel }] : []),
        ...(role.defaultLabel ? [{ k: "Foundry calls it", v: role.defaultLabel }] : []),
      ]
    : [
        { k: "1", v: "Name it, and say what it's for" },
        { k: "2", v: "Choose how it ranks" },
        { k: "3", v: "Start from another role's access" },
        { k: "Then", v: "Check its Access, and give it to people on Members" },
      ];
  const link = "inline-flex items-center gap-1 text-[13px] font-medium text-[var(--brand-700)] hover:underline";
  return (
    <aside className="shrink-0 border-b border-[var(--border-2)] bg-[var(--surface-1)] px-5 py-5 sm:w-64 sm:border-b-0 sm:border-r sm:px-6 sm:py-6">
      <p className="flex min-w-0 items-center gap-1.5 text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-1)]">
        <span className="truncate">{name}</span>
        {locked ? <LockClosedIcon aria-label="Always has everything" className="h-4 w-4 shrink-0 text-[var(--text-4)]" /> : null}
      </p>
      <dl className="mt-4 space-y-3">
        {facts.map((f) => (
          <div key={f.k}>
            <dt className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
              {f.k}
            </dt>
            <dd className="mt-0.5 text-[13px] leading-5 text-[var(--text-2)]">{f.v}</dd>
          </div>
        ))}
      </dl>
      {onOpenAccess || onOpenDashboard ? (
        <div className="mt-5 flex flex-col items-start gap-2 border-t border-[var(--border-2)] pt-4">
          {onOpenAccess ? (
            <button type="button" className={link} onClick={onOpenAccess}>
              Change what it can do
              <ArrowRightIcon aria-hidden className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {onOpenDashboard ? (
            <button type="button" className={link} onClick={onOpenDashboard}>
              Its dashboard
              <ArrowRightIcon aria-hidden className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

/** One product: a header row (name, and how many of its permissions each role has) and, when
 *  open, its permission rows under the role columns, sub-rows indented under the module. The
 *  groups share one table, divided by their headers, rather than each floating in its own box. */
function ProductGroup({
  product,
  permissions,
  shown,
  columns,
  permsOf,
  gridStyle,
  onToggle,
  open,
  onToggleOpen,
}: {
  product: string;
  permissions: readonly PermissionDef[];
  /** The rows a search left; all of them otherwise. */
  shown: readonly PermissionDef[];
  /** The editable columns (Super Admin, locked, is drawn first on its own). */
  columns: Column[];
  permsOf: (key: string) => string[];
  gridStyle: React.CSSProperties;
  onToggle: (key: string, id: string) => void;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const total = permissions.length;
  const count = (key: string) => permissions.filter((p) => permsOf(key).includes(p.id)).length;
  const group = { permissions };

  return (
    <div className="border-b border-[var(--border-1)] last:border-b-0">
      <button
        type="button"
        onClick={onToggleOpen}
        className="grid w-full items-center gap-x-2 bg-[var(--surface-1)] px-4 py-2.5 text-left transition hover:bg-[var(--surface-2)]"
        style={gridStyle}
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
        {columns.map((c) => {
          const n = count(c.key);
          return (
            <span
              key={c.key}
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
              <div key={perm.id} className="grid items-center gap-x-2 px-4 py-3" style={gridStyle}>
                <div className={cn("min-w-0 pr-2", sub && "pl-6")}>
                  <PermissionLabel perm={perm} />
                </div>
                {/* Super Admin: always on, locked. */}
                <div className="flex items-center justify-center">
                  <CheckIcon className="h-4 w-4 text-[var(--text-4)]" aria-label="Always on" />
                </div>
                {columns.map((c) => {
                  const list = permsOf(c.key);
                  const checked = list.includes(perm.id);
                  // HR records and expenses are given to one person, never by a role of the
                  // business's own: the server drops them, so there's no box to tick.
                  if (!c.builtIn && PER_PERSON_PERMISSION_IDS.includes(perm.id)) {
                    return (
                      <div key={c.key} className="flex items-center justify-center">
                        <span
                          className="text-[var(--text-4)]"
                          title="Given to one person at a time, on Members"
                          aria-label={`${c.label}: ${perm.label}, given per person`}
                        >
                          –
                        </span>
                      </div>
                    );
                  }
                  // A sub-permission does nothing without its module, so it can't be ticked while
                  // the module is off: a dash says so, with the reason on hover. A box already
                  // ticked stays usable, so an old grant can still be taken away.
                  const blocked = needsParent(perm.id, list, checked);
                  const needs = blocked ? parentLabel(perm.id) : null;
                  return (
                    <div key={c.key} className="flex items-center justify-center">
                      {blocked ? (
                        <span
                          className="text-[var(--text-4)]"
                          title={needs ? `Turn on ${needs} for ${c.label} first` : undefined}
                          aria-label={`${c.label}: ${perm.label}, needs ${needs ?? "its module"} first`}
                        >
                          –
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          className="app-checkbox cursor-pointer"
                          checked={checked}
                          onChange={() => onToggle(c.key, perm.id)}
                          aria-label={`${c.label}: ${perm.label}`}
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

/** A quiet show/hide control for a part of the page that's there on request. */
function Disclosure({
  open,
  onToggle,
  controls,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  children: React.ReactNode;
}) {
  return (
    <Button type="button" variant="tertiary" size="xs" onClick={onToggle} aria-expanded={open} aria-controls={controls}>
      <ChevronRightIcon aria-hidden className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
      {children}
    </Button>
  );
}
