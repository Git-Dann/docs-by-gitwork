/**
 * Settings → People & access → Members: everyone in the workspace, with the role as an
 * inline dropdown and one ⋯ menu per row (Access…, Archive…).
 *
 * Archive is the ONLY way to take someone out. It replaced a Remove that deleted
 * the membership, which turned out to be the unsafe operation — see
 * `RevokedAccessError` in src/server/auth/effective-user.ts. Nothing here deletes.
 *
 * Below `sm` the table becomes stacked rows (avatar, name, role, menu): a 5-column
 * table at 375px put the actions off the edge of the screen.
 */

"use client";

import { useMemo, useState } from "react";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  AdjustmentsHorizontalIcon,
  ArchiveBoxIcon,
  ArrowUturnLeftIcon,
  EllipsisHorizontalIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { cn } from "@/lib/format";
import { Segmented } from "@/components/ui/segmented";
import { SortHeader } from "@/components/ui/sort-header";
import { useStoredSort } from "@/hooks/use-stored-sort";
import { sortRows } from "@/lib/table-sort";
import {
  ROLES,
  canManageRole,
  isAtLeast,
  normalizeOverrides,
  type RoleId, DEFAULT_PROVISIONED_ROLE } from "@/types/auth";
import { useWorkspaceRoles } from "@/hooks/use-workspace-roles";
import { memberRoleKey } from "@/lib/roles";

export type MemberStatusValue = "active" | "archived" | "expired";

export interface ManagedMember {
  id: string;
  role: string;
  /** One of the business's own roles (§379), when they hold one; `role` is then its level. */
  customRole?: string | null;
  permissions: string[];
  permissionOverrides?: unknown;
  createdAt: string;
  hasSignedIn: boolean;
  status: MemberStatusValue;
  archivedAt: string | null;
  archivedByName: string | null;
  daysUntilPurge: number | null;
  openTaskCount: number;
  user: { id: string; name: string | null; email: string; avatarUrl?: string | null };
}

const RETENTION_DAYS = 30;

function displayName(m: ManagedMember) {
  return m.user.name ?? m.user.email;
}

function overrideCount(m: ManagedMember): number {
  const o = normalizeOverrides(m.permissionOverrides);
  return o.grant.length + o.revoke.length;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

async function call(url: string, init: RequestInit): Promise<string | null> {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  if (res.ok) return null;
  const body = await res.json().catch(() => null);
  return body?.error ?? `Request failed (${res.status})`;
}

export function UserManagementTable({
  members,
  actorRole,
  actorUserId,
  avatar,
  accessSummary,
  onEditAccess,
  onChanged,
}: {
  members: ManagedMember[];
  actorRole: string;
  actorUserId: string | null;
  avatar: (m: ManagedMember) => React.ReactNode;
  accessSummary: (m: ManagedMember) => string;
  onEditAccess: (m: ManagedMember) => void;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const { labelFor, assignableBy } = useWorkspaceRoles();
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [archiving, setArchiving] = useState<ManagedMember | null>(null);
  // `role` is a role KEY: a built-in id, or one of the business's own roles (§379).
  const [roleChange, setRoleChange] = useState<{ member: ManagedMember; role: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const active = useMemo(() => members.filter((m) => m.status === "active"), [members]);
  const archived = useMemo(
    () =>
      members
        .filter((m) => m.status !== "active")
        // Soonest-to-be-removed first: those are the decisions that are running out.
        .sort((a, b) => (a.daysUntilPurge ?? 0) - (b.daysUntilPurge ?? 0)),
    [members],
  );
  // Member and Role sort (remembered in this browser); unsorted, each tab keeps its own order.
  const { sort, sortBy } = useStoredSort("foundry.team.sort.v1", ["member", "role"] as const, { role: "desc" });
  const roleRank = (r: string) => ROLES.find((x) => x.id === r)?.rank ?? 0;
  const unsorted = tab === "active" ? active : archived;
  const rows = sort ? sortRows(unsorted, (m) => (sort.key === "member" ? displayName(m) : roleRank(m.role)), sort.dir) : unsorted;

  // Only the roles this person is allowed to hand out. An Admin cannot make anyone
  // an Admin; nobody can assign a role above their own.
  const assignable = assignableBy(actorRole);

  async function applyRole(member: ManagedMember, role: string) {
    setBusyId(member.id);
    const failure = await call(`/api/team/members/${member.id}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
    setBusyId(null);
    if (failure) {
      toast.error(`Couldn't change ${displayName(member)}'s role`, failure);
    } else {
      toast.success(`${displayName(member)} is now ${labelFor(role, role)}`);
      await onChanged();
    }
  }

  function onRoleSelected(member: ManagedMember, role: string) {
    if (role === memberRoleKey(member.role, member.customRole)) return;
    // ⚠️ A role change resets the member's per-person overrides (updateMember in
    // src/server/team.ts). From a dropdown that would be a silent loss of whatever
    // custom access someone was given, so it is confirmed first when there is any.
    if (overrideCount(member) > 0) {
      setRoleChange({ member, role });
      return;
    }
    void applyRole(member, role);
  }

  async function restore(member: ManagedMember) {
    setBusyId(member.id);
    const failure = await call(`/api/team/members/${member.id}/restore`, { method: "POST" });
    setBusyId(null);
    if (failure) {
      toast.error(`Couldn't restore ${displayName(member)}`, failure);
    } else {
      toast.success(`${displayName(member)} is back`, "Their role and access are as they were.");
      await onChanged();
    }
  }

  /** The role cell: an inline select when this person may change it, a label otherwise. */
  function roleControl(m: ManagedMember, className?: string) {
    const self = actorUserId != null && m.user.id === actorUserId;
    const manageable = canManageRole(actorRole, m.role) && !self;
    if (m.status === "active" && manageable) {
      return (
        <select
          aria-label={`Role for ${displayName(m)}`}
          className={cn("app-select-compact app-select-chevron pr-7", className)}
          value={memberRoleKey(m.role, m.customRole)}
          disabled={busyId === m.id}
          onChange={(e) => onRoleSelected(m, e.target.value)}
        >
          {/* The current role is always listed, even when it is one the actor could
              not assign, so the control never shows a value it does not contain. */}
          {!assignable.some((r) => r.key === memberRoleKey(m.role, m.customRole)) ? (
            <option value={memberRoleKey(m.role, m.customRole)} disabled>
              {labelFor(m.role, m.customRole)}
            </option>
          ) : null}
          {assignable.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
      );
    }
    return (
      <span
        className={cn(
          "inline-block rounded-[4px] px-2 py-0.5 text-xs font-medium",
          isAtLeast(m.role, "ADMIN")
            ? "bg-[var(--brand-50)] text-[var(--brand-700)]"
            : "bg-[var(--surface-2)] text-[var(--text-3)]",
        )}
        title={self ? "You can't change your own role." : undefined}
      >
        {labelFor(m.role, m.customRole)}
      </span>
    );
  }

  /** The one control per row: a ⋯ menu for active members, Restore for archived ones. */
  function rowAction(m: ManagedMember) {
    const self = actorUserId != null && m.user.id === actorUserId;
    const canAccess = canManageRole(actorRole, m.role);
    const canArchive = canAccess && !self;
    if (m.status === "active") {
      if (!canAccess && !canArchive) return null;
      return (
        <Menu>
          <MenuButton
            aria-label={`Actions for ${displayName(m)}`}
            disabled={busyId === m.id}
            className="app-button app-button-tertiary app-button-icon-sm"
          >
            <EllipsisHorizontalIcon className="h-5 w-5" />
          </MenuButton>
          <MenuItems anchor="bottom end" className={`${menuPanel} w-44`}>
            {canAccess ? (
              <MenuItem>
                <button type="button" onClick={() => onEditAccess(m)} className={`${menuItem} gap-2`}>
                  <AdjustmentsHorizontalIcon className="h-4 w-4" />
                  Access…
                </button>
              </MenuItem>
            ) : null}
            {canArchive ? (
              <MenuItem>
                <button
                  type="button"
                  onClick={() => setArchiving(m)}
                  className={`${menuItem} gap-2 text-[var(--danger-600)]`}
                >
                  <ArchiveBoxIcon className="h-4 w-4" />
                  Archive…
                </button>
              </MenuItem>
            ) : null}
          </MenuItems>
        </Menu>
      );
    }
    if (m.status === "archived" && canManageRole(actorRole, m.role)) {
      return (
        <Button type="button" variant="secondary" size="xs" onClick={() => void restore(m)} loading={busyId === m.id}>
          <ArrowUturnLeftIcon className="h-3.5 w-3.5" />
          Restore
        </Button>
      );
    }
    return null;
  }

  function nameBlock(m: ManagedMember) {
    const self = actorUserId != null && m.user.id === actorUserId;
    return (
      <div className="flex min-w-0 items-center gap-3">
        {avatar(m)}
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-[var(--text-1)]" title={displayName(m)}>
            {displayName(m)}
            {self ? <span className="ml-1.5 text-xs font-normal text-[var(--text-4)]">(you)</span> : null}
            {/* Only the exception is labelled. Signed-in is the normal case, and "Active"
                is reserved for the active/archived status. */}
            {!m.hasSignedIn ? (
              <span className="ml-2 text-xs font-normal text-[var(--text-4)]" title="Added or invited, but hasn't signed in yet">
                Not signed in yet
              </span>
            ) : null}
          </p>
          <p className="truncate text-xs text-[var(--text-4)]" title={m.user.email}>
            {m.user.email}
          </p>
        </div>
      </div>
    );
  }

  function restoreBy(m: ManagedMember) {
    if (m.status === "expired") return <span className="text-[var(--text-4)]">Window passed</span>;
    return (
      <span className={cn((m.daysUntilPurge ?? 0) <= 7 ? "text-[var(--warning-text)]" : "text-[var(--text-2)]")}>
        {m.daysUntilPurge} day{m.daysUntilPurge === 1 ? "" : "s"} left
      </span>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
        <Segmented
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: "active", label: "Active", count: active.length },
            { value: "archived", label: "Archived", count: archived.length },
          ]}
        />
        <p className="text-xs text-[var(--text-4)]">
          {tab === "active"
            ? `Archived people can be restored for ${RETENTION_DAYS} days.`
            : `Restore brings back their role and access. After ${RETENTION_DAYS} days they're removed.`}
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--text-4)]">
          {tab === "active" ? "No active members." : "Nobody is archived."}
        </p>
      ) : (
        <>
          {/* Phone: stacked rows. */}
          <ul className="divide-y divide-[var(--border-2)] border-y border-[var(--border-2)] sm:hidden">
            {rows.map((m) => (
              <li key={m.id} className={cn("flex items-center gap-2 py-3", m.status !== "active" && "opacity-75")}>
                <div className="min-w-0 flex-1">
                  {nameBlock(m)}
                  <div className="mt-2 pl-11 text-xs">
                    {m.status === "active" ? roleControl(m, "w-full max-w-[200px] text-base") : restoreBy(m)}
                  </div>
                </div>
                <div className="shrink-0">{rowAction(m)}</div>
              </li>
            ))}
          </ul>

          {/* Wider: the table, in its own scroller (CLAUDE.md §45.2). */}
          <div className="app-table-shell hidden sm:block">
            <div className="overflow-x-auto">
              <table className="app-table app-table--dense w-full min-w-[680px]">
                <thead>
                  <tr>
                    <SortHeader label="Member" k="member" sort={sort} onSort={sortBy} />
                    <SortHeader label="Role" k="role" sort={sort} onSort={sortBy} className="w-[160px]" />
                    <th className="text-left">{tab === "active" ? "Access" : "Archived"}</th>
                    <th className="w-[120px] text-left">{tab === "active" ? "Open work" : "Restore by"}</th>
                    <th className={cn("text-right", tab === "active" ? "w-[56px]" : "w-[120px]")}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.id} className={cn(m.status !== "active" && "opacity-75")}>
                      <td>{nameBlock(m)}</td>
                      <td>{m.status === "active" ? roleControl(m, "w-full") : roleControl(m)}</td>
                      <td className="text-xs text-[var(--text-3)]">
                        {m.status === "active" ? (
                          <span className="block truncate" title={accessSummary(m)}>
                            {accessSummary(m)}
                          </span>
                        ) : (
                          <span>
                            {formatDate(m.archivedAt)}
                            {m.archivedByName ? <span className="text-[var(--text-4)]"> · by {m.archivedByName}</span> : null}
                          </span>
                        )}
                      </td>
                      <td className="text-xs">
                        {m.status === "active" ? (
                          m.openTaskCount > 0 ? (
                            <span className="text-[var(--text-2)]">{m.openTaskCount} open</span>
                          ) : (
                            <span className="text-[var(--text-4)]">—</span>
                          )
                        ) : (
                          restoreBy(m)
                        )}
                      </td>
                      <td>
                        <div className="flex items-center justify-end">{rowAction(m)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "archived" ? <ReinstatePanel actorRole={actorRole} onDone={onChanged} /> : null}

      <ArchiveDialog
        member={archiving}
        onClose={() => setArchiving(null)}
        onArchived={async (m) => {
          setArchiving(null);
          toast.success(`${displayName(m)} is archived`, `You can restore them for ${RETENTION_DAYS} days.`);
          await onChanged();
        }}
      />

      <Modal
        open={roleChange != null}
        onClose={() => setRoleChange(null)}
        title="Change role?"
        panelClassName="w-full max-w-md"
      >
        {roleChange ? (
          <>
            <div className="space-y-2 px-5 py-4 text-sm text-[var(--text-2)]">
              <p>
                Make <strong>{displayName(roleChange.member)}</strong> a{" "}
                <strong>{labelFor(roleChange.role, roleChange.role)}</strong>?
              </p>
              <p className="text-[var(--text-3)]">
                They have {overrideCount(roleChange.member)} custom permission
                {overrideCount(roleChange.member) === 1 ? "" : "s"} set on top of their role.
                Changing role resets those to the new role&rsquo;s defaults.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
              <Button type="button" variant="secondary" size="sm" onClick={() => setRoleChange(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  const next = roleChange;
                  setRoleChange(null);
                  void applyRole(next.member, next.role);
                }}
              >
                Change role
              </Button>
            </div>
          </>
        ) : null}
      </Modal>
    </div>
  );
}

function ArchiveDialog({
  member,
  onClose,
  onArchived,
}: {
  member: ManagedMember | null;
  onClose: () => void;
  onArchived: (member: ManagedMember) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!member) return;
    setBusy(true);
    setError(null);
    const failure = await call(`/api/team/members/${member.id}/archive`, { method: "POST" });
    setBusy(false);
    if (failure) setError(failure);
    else await onArchived(member);
  }

  return (
    <Modal
      open={member != null}
      onClose={onClose}
      title={member ? `Archive ${displayName(member)}?` : "Archive?"}
      panelClassName="w-full max-w-lg"
    >
      {member ? (
        <>
          <div className="space-y-3 px-5 py-4 text-sm text-[var(--text-2)]">
            <ul className="space-y-2 text-[13px] leading-5 text-[var(--text-3)]">
              <li>
                They lose access to Foundry straight away — on the web, iOS and desktop — and stop
                appearing anywhere in Foundry, including notifications.
              </li>
              {member.openTaskCount > 0 ? (
                <li className="text-[var(--text-1)]">
                  <strong>
                    {member.openTaskCount} open task{member.openTaskCount === 1 ? " is" : "s are"} still
                    assigned to them.
                  </strong>{" "}
                  Reassign {member.openTaskCount === 1 ? "it" : "them"} first, or{" "}
                  {member.openTaskCount === 1 ? "it'll" : "they'll"} be left without an owner.
                </li>
              ) : null}
              <li>
                You can restore them for {RETENTION_DAYS} days with their role and access exactly as now.
                After that they&rsquo;re removed from the workspace; work they did stays attributed to them.
              </li>
              <li>
                This doesn&rsquo;t touch their Google account. Suspend it in Google Admin as well, or they
                keep Gmail and any shared Drive folders.
              </li>
            </ul>
            {error ? <p className="text-[13px] text-[var(--danger-500)]">{error}</p> : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" variant="danger" size="sm" onClick={confirm} loading={busy}>
              Archive
            </Button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

/**
 * For someone past the restore window (or removed before archiving existed). Sign-in
 * refuses a person with a User row and no membership — it no longer re-provisions
 * them — so this is the only way they can get back in under their own email.
 */
function ReinstatePanel({ actorRole, onDone }: { actorRole: string; onDone: () => Promise<void> | void }) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const { labelFor } = useWorkspaceRoles();
  // Built-in roles only: someone coming back is given a role, then moved to one of the
  // business's own on the Members list if they need it.
  const assignable = ROLES.filter((r) => canManageRole(actorRole, r.id));
  const [role, setRole] = useState<RoleId>(
    (assignable.find((r) => r.id === DEFAULT_PROVISIONED_ROLE)?.id ?? assignable[assignable.length - 1]?.id ?? "STAFF") as RoleId,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const address = email.trim().toLowerCase();
    const failure = await call("/api/team/members/reinstate", {
      method: "POST",
      body: JSON.stringify({ email: address, role }),
    });
    setBusy(false);
    if (failure) {
      setError(failure);
      toast.error(`Couldn't bring back ${address}`, failure);
    } else {
      toast.success(`${address} can sign in again`);
      setEmail("");
      await onDone();
    }
  }

  return (
    <div className="mt-6">
      <h3 className="text-sm font-semibold text-[var(--text-1)]">Bring someone back after {RETENTION_DAYS} days</h3>
      <p className="mt-0.5 text-xs text-[var(--text-4)]">
        Once the restore window has passed they&rsquo;re no longer listed. Add them back by email.
      </p>
      {/* A grid, not a flex row: `app-input` is `width: 100%`, which wins a flex row
          and stacked the email, role and button into three full-width lines. */}
      <form
        className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-center"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          className="app-input text-base sm:text-sm"
          type="email"
          placeholder="name@gitwork.co.uk"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-label="Email to bring back"
        />
        <select
          className="app-select-compact app-select-chevron pr-7 text-base sm:text-sm"
          value={role}
          onChange={(e) => setRole(e.target.value as RoleId)}
          aria-label="Role to bring them back as"
        >
          {assignable.map((r) => (
            <option key={r.id} value={r.id}>
              {labelFor(r.id)}
            </option>
          ))}
        </select>
        <Button type="submit" variant="secondary" size="sm" loading={busy} disabled={!email.trim()}>
          Bring back
        </Button>
      </form>
      {error ? <p className="mt-2 text-[13px] text-[var(--danger-500)]">{error}</p> : null}
    </div>
  );
}
