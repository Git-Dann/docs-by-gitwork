"use client";

// Settings → People & access → Members: everyone in the workspace, adding people (an
// invite link, or a guest with a password), the open invites, and merging two accounts.
//
// The pieces with real weight live under ./team/: the members table, one member's Access
// dialog, and Merge accounts.

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { CheckIcon, ClipboardDocumentIcon, PencilIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { Segmented } from "@/components/ui/segmented";
import { UserManagementTable, type ManagedMember } from "@/components/settings/team/user-management-table";
import { MemberAccessModal } from "@/components/settings/team/member-access-modal";
import { MergeAccountsCard } from "@/components/settings/team/merge-accounts";
import { cn } from "@/lib/format";
import { PERMISSION_CATALOG, ROLES, canManageRole, isAtLeast, isSuperAdmin } from "@/types/auth";
import { useWorkspaceRoles } from "@/hooks/use-workspace-roles";

interface Invite {
  id: string;
  token: string;
  label: string | null;
  email?: string | null;
  role?: string | null;
  isDeveloper?: boolean;
  status: string;
  createdAt: string;
  invitedBy: { name: string | null; email: string };
  acceptedBy: { name: string | null; email: string } | null;
}

/** The managed-member row — see ManagedMember for the lifecycle fields. */
type Member = ManagedMember;

const INVITE_STATUS_WORDS: Record<string, { label: string; tone: "success" | "muted" }> = {
  ACCEPTED: { label: "Used", tone: "success" },
  REVOKED: { label: "Revoked", tone: "muted" },
};

/** Member avatar: profile photo when present, initial fallback otherwise. */
function MemberAvatar({ user, size = 32 }: { user: Member["user"]; size?: number }) {
  const initial = (user.name ?? user.email)[0]?.toUpperCase() ?? "?";
  if (user.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- dynamic user avatar, not a static asset
      <img src={user.avatarUrl} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
    );
  }
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full bg-[var(--brand-100)] font-semibold text-[var(--brand-700)]"
      style={{ width: size, height: size, fontSize: size <= 32 ? 12 : 14 }}
    >
      {initial}
    </div>
  );
}

export function TeamSection() {
  const { data: session } = useSession();
  const toast = useToast();
  const { labelFor } = useWorkspaceRoles();
  const sessionRole = session?.user?.role ?? "";
  const sessionUserId = session?.user?.id ?? null;
  const isAdmin = isAtLeast(sessionRole, "ADMIN");
  const baseUrl = typeof window !== "undefined" ? window.location.origin : "";

  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("");
  const [inviteDeveloper, setInviteDeveloper] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // §430: a synchronous guard (`creating` lags a render), so a double click can't mint two invites.
  const creatingRef = useRef(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [accessMember, setAccessMember] = useState<Member | null>(null);
  const [addMode, setAddMode] = useState<"invite" | "guest">("invite");
  const [showPastInvites, setShowPastInvites] = useState(false);
  const [revoking, setRevoking] = useState<Invite | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

  // Guest: name + email + password, because a guest has no Gitwork Google account and
  // therefore cannot use an invite link — the flow every other member uses.
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestPassword, setGuestPassword] = useState("");
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [membersRes, invitesRes] = await Promise.all([
      fetch("/api/team/members"),
      fetch("/api/team/invites"),
    ]);
    if (membersRes.ok) setMembers(await membersRes.json().then((r) => r.data ?? r));
    if (invitesRes.ok) setInvites(await invitesRes.json().then((r) => r.data ?? r));
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createGuest() {
    setGuestError(null);
    if (guestPassword.length < 8) {
      setGuestError("The password needs to be at least 8 characters.");
      return;
    }
    setGuestBusy(true);
    const email = guestEmail.trim().toLowerCase();
    const res = await fetch("/api/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: guestName.trim(),
        email,
        password: guestPassword,
        // A guest starts with nothing on purpose — you turn products on afterwards via
        // Access. Sending permissions here would mean forgetting to is what grants them.
        role: "GUEST",
        permissions: [],
      }),
    });
    const json = await res.json().catch(() => null);
    if (res.ok) {
      toast.success(`${email} can now sign in`, "They can't open anything yet. Choose Access in their row's menu to grant some.");
      setGuestName("");
      setGuestEmail("");
      setGuestPassword("");
      await load();
    } else {
      const message = json?.error ?? "Could not create that guest.";
      setGuestError(message);
      toast.error("Couldn't add the guest", message);
    }
    setGuestBusy(false);
  }

  async function createInvite() {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    // §430: try/finally so a network throw can't leave the button stuck on "creating".
    try {
      const res = await fetch("/api/team/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim() || undefined,
          email: inviteEmail.trim() || undefined,
          role: inviteRole || undefined,
          isDeveloper: inviteDeveloper,
        }),
      });
      if (res.ok) {
        setLabel("");
        setInviteEmail("");
        setInviteRole("");
        setInviteDeveloper(false);
        setInviteError(null);
        toast.success("Invite link created", "Copy it from Invites below.");
        await load();
      } else {
        const json = await res.json().catch(() => null);
        const message = json?.error ?? "Could not create that invite.";
        setInviteError(message);
        toast.error("Couldn't create the invite", message);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not create that invite.";
      setInviteError(message);
      toast.error("Couldn't create the invite", message);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  /** Revoke a live invite, or take a used / revoked one off the list (same endpoint). */
  async function deleteInvite(invite: Invite) {
    const res = await fetch(`/api/team/invites/${invite.id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success(invite.status === "PENDING" ? "Invite revoked" : "Removed from the list");
    } else {
      const json = await res.json().catch(() => null);
      toast.error(invite.status === "PENDING" ? "Couldn't revoke the invite" : "Couldn't remove it", json?.error);
    }
    await load();
  }

  async function confirmRevoke() {
    if (!revoking) return;
    setRevokeBusy(true);
    await deleteInvite(revoking);
    setRevokeBusy(false);
    setRevoking(null);
  }

  async function copyLink(token: string, id: string) {
    try {
      await navigator.clipboard.writeText(`${baseUrl}/invite/${token}`);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error("Couldn't copy the link", "Select it and copy it by hand.");
    }
  }

  function startEditLabel(invite: Invite) {
    setEditingId(invite.id);
    setEditingLabel(invite.label ?? "");
  }

  async function saveLabel(id: string) {
    setEditingId(null);
    const res = await fetch(`/api/team/invites/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: editingLabel.trim() || null }),
    });
    if (!res.ok) toast.error("Couldn't save the note");
    await load();
  }

  const pendingInvites = invites.filter((i) => i.status === "PENDING");
  const pastInvites = invites.filter((i) => i.status !== "PENDING");

  // Sort: Super Admin → Admin → Staff → Developer, then A-Z within each group.
  const ROLE_ORDER: Record<string, number> = {
    SUPER_ADMIN: 0,
    ADMIN: 1,
    STAFF: 2,
    DEVELOPER: 3,
  };
  const sortedMembers = [...members].sort((a, b) => {
    const ra = ROLE_ORDER[a.role] ?? 99;
    const rb = ROLE_ORDER[b.role] ?? 99;
    if (ra !== rb) return ra - rb;
    const na = (a.user.name ?? a.user.email).toLowerCase();
    const nb = (b.user.name ?? b.user.email).toLowerCase();
    return na.localeCompare(nb);
  });

  // Roles an invite can carry. Blank means the default, Developer.
  const inviteRoles = ROLES.filter((r) => r.id !== "DEVELOPER" && canManageRole(sessionRole, r.id));

  return (
    <div className="proposal-form-theme space-y-8">
      {/* Members: the reason anyone opens this page, so it comes first. */}
      <SettingsCard title="Members">
        {loading ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : (
          <UserManagementTable
            members={sortedMembers}
            actorRole={sessionRole}
            actorUserId={sessionUserId}
            avatar={(m) => <MemberAvatar user={m.user} size={32} />}
            accessSummary={(m) => accessSummary(m.role, m.permissions)}
            onEditAccess={(m) => setAccessMember(m)}
            onChanged={load}
          />
        )}
      </SettingsCard>

      {/* Add people: an invite link for a work Google account, or a guest with a password. */}
      {isAdmin ? (
        <SettingsCard
          title="Add people"
          description={
            addMode === "invite"
              ? "A link for a work Google account. Anyone with it can join, unless you give an email: then only that address can."
              : "For someone outside Gitwork. They start with no access, and Foundry never emails the password: tell them yourself."
          }
          right={
            <Segmented
              label="Add"
              value={addMode}
              onChange={setAddMode}
              options={[
                { value: "invite", label: "Invite link" },
                { value: "guest", label: "Guest" },
              ]}
            />
          }
        >
          {addMode === "invite" ? (
            <form
              className="grid gap-x-5 gap-y-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void createInvite();
              }}
            >
              <div>
                <label htmlFor="invite-email" className="app-field-label mb-1.5">
                  Email (optional)
                </label>
                <input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="name@gitwork.co.uk"
                  className="app-input text-base sm:text-sm"
                />
              </div>
              <div>
                <label htmlFor="invite-role" className="app-field-label mb-1.5">
                  Role
                </label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="app-select w-full text-base sm:text-sm"
                >
                  <option value="">{labelFor("DEVELOPER")}</option>
                  {inviteRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {labelFor(r.id)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="invite-note" className="app-field-label mb-1.5">
                  Note (optional)
                </label>
                <input
                  id="invite-note"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="For Sarah"
                  className="app-input text-base sm:text-sm"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 self-end pb-2.5 text-sm text-[var(--text-2)]">
                <input
                  type="checkbox"
                  checked={inviteDeveloper}
                  onChange={(e) => setInviteDeveloper(e.target.checked)}
                  className="app-checkbox"
                />
                List under Staff &rarr; Developers
              </label>
              {inviteError ? (
                <p role="alert" className="text-xs text-[var(--danger-500)] sm:col-span-2">
                  {inviteError}
                </p>
              ) : null}
              <div className="flex justify-end border-t border-[var(--border-2)] pt-4 sm:col-span-2">
                <Button type="submit" variant="primary" loading={creating}>
                  Create link
                </Button>
              </div>
            </form>
          ) : (
            <form
              className="grid gap-x-5 gap-y-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void createGuest();
              }}
            >
              <div>
                <label htmlFor="guest-name" className="app-field-label mb-1.5">
                  Name
                </label>
                <input
                  id="guest-name"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  className="app-input text-base sm:text-sm"
                  autoComplete="off"
                />
              </div>
              <div>
                <label htmlFor="guest-email" className="app-field-label mb-1.5">
                  Email
                </label>
                <input
                  id="guest-email"
                  type="email"
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  className="app-input text-base sm:text-sm"
                  autoComplete="off"
                />
              </div>
              <div>
                <label htmlFor="guest-password" className="app-field-label mb-1.5">
                  Password (at least 8 characters)
                </label>
                <input
                  id="guest-password"
                  type="password"
                  value={guestPassword}
                  onChange={(e) => setGuestPassword(e.target.value)}
                  className="app-input text-base sm:text-sm"
                  autoComplete="new-password"
                />
              </div>
              {guestError ? (
                <p role="alert" className="text-xs text-[var(--danger-500)] sm:col-span-2">
                  {guestError}
                </p>
              ) : null}
              <div className="flex justify-end border-t border-[var(--border-2)] pt-4 sm:col-span-2">
                <Button
                  type="submit"
                  variant="primary"
                  loading={guestBusy}
                  disabled={!guestName.trim() || !guestEmail.trim() || !guestPassword}
                >
                  Add guest
                </Button>
              </div>
            </form>
          )}
        </SettingsCard>
      ) : null}

      {/* Invites: the open ones, with the used and revoked ones folded away. */}
      {pendingInvites.length > 0 || pastInvites.length > 0 ? (
        <SettingsCard
          title="Invites"
          right={
            pastInvites.length > 0 ? (
              <Button type="button" variant="tertiary" size="xs" onClick={() => setShowPastInvites((v) => !v)}>
                {showPastInvites ? "Hide used" : `Show used (${pastInvites.length})`}
              </Button>
            ) : undefined
          }
        >
          {pendingInvites.length === 0 ? <p className="text-sm text-[var(--text-3)]">No open invites.</p> : null}
          <div className="divide-y divide-[var(--border-2)]">
            {pendingInvites.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0">
                <div className="min-w-0 flex-1 basis-60">
                  {editingId === inv.id ? (
                    <input
                      autoFocus
                      value={editingLabel}
                      onChange={(e) => setEditingLabel(e.target.value)}
                      onBlur={() => saveLabel(inv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveLabel(inv.id);
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      aria-label="Note"
                      className="app-input-compact mb-0.5 w-full text-base sm:text-sm"
                      placeholder="Add a note…"
                    />
                  ) : isAdmin ? (
                    <button
                      type="button"
                      onClick={() => startEditLabel(inv)}
                      className="group flex max-w-full items-center gap-1.5 truncate text-left text-sm font-medium text-[var(--text-1)] hover:text-[var(--brand-700)]"
                      title="Edit the note"
                    >
                      <span className="truncate">{inv.label ?? "Invite link"}</span>
                      <PencilIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)] opacity-0 transition-opacity group-hover:opacity-100" />
                    </button>
                  ) : (
                    <p className="truncate text-sm font-medium text-[var(--text-1)]">{inv.label ?? "Invite link"}</p>
                  )}
                  <p className="mt-0.5 truncate text-xs text-[var(--text-3)]" title={inv.email ?? undefined}>
                    {inv.email ? `For ${inv.email}` : "Anyone with the link"}
                    {` · joins as ${labelFor(inv.role ?? "DEVELOPER")}`}
                    {inv.isDeveloper ? " · listed under Developers" : ""}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-[var(--text-4)]" title={`${baseUrl}/invite/${inv.token}`}>
                    Created by {inv.invitedBy.name ?? inv.invitedBy.email} ·{" "}
                    {new Date(inv.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button type="button" variant="secondary" size="xs" onClick={() => void copyLink(inv.token, inv.id)}>
                    {copiedId === inv.id ? (
                      <CheckIcon className="h-3.5 w-3.5 text-[var(--success-text)]" />
                    ) : (
                      <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                    )}
                    {copiedId === inv.id ? "Copied" : "Copy link"}
                  </Button>
                  {isAdmin ? (
                    <Button type="button" variant="tertiary" size="xs" onClick={() => setRevoking(inv)}>
                      Revoke
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
            {showPastInvites
              ? pastInvites.map((inv) => {
                  const status = INVITE_STATUS_WORDS[inv.status] ?? { label: "Closed", tone: "muted" as const };
                  return (
                    <div key={inv.id} className="flex items-center gap-4 py-3 first:pt-0">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--text-2)]">{inv.label ?? "Invite link"}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-4)]">
                          <span
                            className={cn(
                              "widget-status-dot",
                              status.tone === "success" ? "widget-status-dot--success" : null,
                            )}
                            aria-hidden
                          />
                          <span className="truncate">
                            {status.label}
                            {inv.acceptedBy ? ` by ${inv.acceptedBy.name ?? inv.acceptedBy.email}` : ""}
                          </span>
                        </p>
                      </div>
                      {isAdmin ? (
                        <Button type="button" variant="tertiary" size="xs" onClick={() => void deleteInvite(inv)}>
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  );
                })
              : null}
          </div>
        </SettingsCard>
      ) : null}

      {accessMember ? (
        <MemberAccessModal
          member={accessMember}
          actorRole={sessionRole}
          avatar={<MemberAvatar user={accessMember.user} size={40} />}
          onClose={() => setAccessMember(null)}
          onSaved={async () => {
            setAccessMember(null);
            await load();
          }}
        />
      ) : null}

      <Modal
        open={revoking != null}
        onClose={() => !revokeBusy && setRevoking(null)}
        title="Revoke this invite?"
        panelClassName="w-full max-w-md"
      >
        <div className="px-5 py-4 text-sm text-[var(--text-2)]">
          The link stops working straight away. Anyone who hasn&rsquo;t used it yet can&rsquo;t join with it.
        </div>
        <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
          <Button type="button" variant="secondary" onClick={() => setRevoking(null)} disabled={revokeBusy}>
            Cancel
          </Button>
          <Button type="button" variant="danger" onClick={() => void confirmRevoke()} loading={revokeBusy}>
            Revoke
          </Button>
        </div>
      </Modal>

      {/* Merge accounts — Super Admin only */}
      {isSuperAdmin(sessionRole) ? <MergeAccountsCard members={sortedMembers} onMerged={load} /> : null}
    </div>
  );
}

const ALL_MODULE_IDS = PERMISSION_CATALOG.flatMap((g) => g.permissions)
  .filter((p) => p.category === "module")
  .map((p) => p.id);

/** One-line summary of a member's effective access for the members table. */
function accessSummary(role: string, permissions: string[]): string {
  if (isAtLeast(role, "ADMIN")) return "Full access";
  const moduleCount = ALL_MODULE_IDS.filter((id) => permissions.includes(id)).length;
  const parts = [`${moduleCount} product${moduleCount === 1 ? "" : "s"}`];
  parts.push(permissions.includes("seeAllClients") ? "all clients" : "their clients");
  if (!permissions.includes("code.viewRates")) parts.push("no rates");
  return parts.join(" · ");
}
