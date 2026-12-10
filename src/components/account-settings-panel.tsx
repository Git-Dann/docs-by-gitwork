"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { PencilSquareIcon } from "@heroicons/react/24/outline";
import { useAccount, useUpdateAccount } from "@/hooks/use-account";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/settings-card";
import { AvatarEditModal, type AvatarEditResult } from "@/components/account/avatar-edit-modal";
import { resolveAvatar } from "@/lib/avatar";
import { Avatar } from "@/components/ui/avatar";
import { isPasswordLoginAllowed, roleLabel } from "@/types/auth";
import Link from "next/link";
import { usePermissions } from "@/hooks/use-permissions";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

/**
 * Settings → Profile. Where a business has Staff, a person's photo, name, password and public
 * page all live on their own profile (Backstage → Me, or their page on Staff), so this points
 * there instead of being a second place to manage the same things. Guests, and businesses
 * without Staff, keep the form here.
 */
export function AccountSettingsPanel() {
  const perms = usePermissions();
  const account = useAccount();
  const oneProfile = !perms.isPending && !perms.isExternal && perms.hasModule("codeclear") && perms.can("backstage");
  if (oneProfile) {
    return (
      <div className="proposal-form-theme space-y-6">
        <SettingsCard title="Your details" description="Your photo, name, password and public page are all on your profile.">
          <ProfileLinkRow />
        </SettingsCard>
      </div>
    );
  }
  const ownsOwnName = isPasswordLoginAllowed(account.data?.role, account.data?.workspaceSlug);
  return (
    <div className="proposal-form-theme space-y-6">
      <SettingsCard
        title="Your details"
        description={ownsOwnName ? "How you appear to everyone in Foundry." : "Your name and email come from your Google sign-in."}
      >
        <AccountProfileBody />
      </SettingsCard>
      {/* Only an account that actually signs in with a password gets this. For a
          Google account the field is dead weight and inviting them to set one would
          imply it does something. */}
      {ownsOwnName ? (
        <SettingsCard title="Password" description="Change the one you were sent to something only you know.">
          <PasswordBody />
        </SettingsCard>
      ) : null}
    </div>
  );
}

/** Whether this person signs in with a password, so their name and password are theirs to change. */
export function useOwnsPassword(): boolean {
  const account = useAccount();
  return isPasswordLoginAllowed(account.data?.role, account.data?.workspaceSlug);
}

/**
 * Your account on your own Staff profile, opened from the profile banner: the photo editor, and
 * (for a password sign-in) your name and password in one small dialog. The banner already shows
 * your photo, name and email, so there is no card of its own.
 */
export function AccountEditors({
  photoOpen,
  onPhotoClose,
  detailsOpen,
  onDetailsClose,
  onSaved,
}: {
  photoOpen: boolean;
  onPhotoClose: () => void;
  detailsOpen: boolean;
  onDetailsClose: () => void;
  /** After a new photo is saved, so the page showing it can refresh. */
  onSaved?: () => void;
}) {
  const { data: session } = useSession();
  const account = useAccount();
  const updateAccount = useUpdateAccount();
  const toast = useToast();
  const profile = account.data;
  const name = session?.user?.name || profile?.name || "";
  const ownsPassword = isPasswordLoginAllowed(profile?.role, profile?.workspaceSlug);

  function handleSave(result: AvatarEditResult) {
    updateAccount.mutate(result, {
      onSuccess: () => {
        onPhotoClose();
        onSaved?.();
      },
      onError: (err) => toast.error("Couldn't save your photo", err instanceof Error ? err.message : "Try again."),
    });
  }

  return (
    <>
      <AvatarEditModal
        open={photoOpen}
        onClose={onPhotoClose}
        name={name}
        googleAvatarUrl={session?.user?.image ?? ""}
        initialAvatarUrl={profile?.avatarUrl ?? ""}
        initialPosition={profile?.avatarPosition ?? ""}
        saving={updateAccount.isPending}
        onSave={handleSave}
      />
      <Modal open={detailsOpen && ownsPassword} onClose={onDetailsClose} title="YOUR ACCOUNT" panelClassName="w-full max-w-lg">
        <div className="proposal-form-theme max-h-[70vh] space-y-5 overflow-y-auto p-5">
          <NameField initial={name} labelled />
          <div className="border-t border-[var(--border-1)] pt-4">
            <p className="mb-2 text-sm font-medium text-[var(--text-2)]">Password</p>
            <PasswordBody />
          </div>
        </div>
      </Modal>
    </>
  );
}

/** Who you are, in one row, and the way to your profile, where all of it is edited. */
function ProfileLinkRow() {
  const { data: session } = useSession();
  const profile = useAccount().data;
  const name = session?.user?.name || profile?.name || "";
  const email = session?.user?.email || profile?.email || "";
  const avatar = resolveAvatar(profile?.avatarUrl, session?.user?.image);
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Avatar src={avatar.isInitials ? null : avatar.src} name={name || email} size={56} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-[var(--text-1)]">{name || "—"}</p>
        <p className="truncate text-sm text-[var(--text-3)]">{email}</p>
      </div>
      <Link href="/app/backstage?area=me" className="app-button app-button-primary app-button-sm shrink-0">
        Open my profile
      </Link>
    </div>
  );
}

function AccountProfileBody() {
  const { data: session } = useSession();
  const accountQuery = useAccount();
  const updateAccount = useUpdateAccount();
  const toast = useToast();

  const profile = accountQuery.data;

  // Identity strings prefer the live session so the page renders instantly while
  // /api/account is in flight, and fall back to the fetched profile.
  //
  // ⚠️ The fallback is load-bearing, not belt-and-braces. A password sign-in carries no
  // Google profile, so for a guest the session values were empty and this page rendered
  // two em-dashes where their name and email should be.
  const sessionName = session?.user?.name || profile?.name || "";
  const sessionEmail = session?.user?.email || profile?.email || "";

  // A guest has no Google account, so their name is theirs to set — and the copy on this
  // page must not tell them to go and change it in a Google profile they do not have.
  const ownsOwnName = isPasswordLoginAllowed(profile?.role, profile?.workspaceSlug);
  const googleAvatarUrl = session?.user?.image ?? "";

  const [editing, setEditing] = useState(false);

  // The same resolution the sidebar uses, so this matches the avatar everywhere else.
  // The served image is already cut square around the chosen focus (src/server/avatar-response.ts).
  const resolved = resolveAvatar(profile?.avatarUrl, googleAvatarUrl);

  function handleSave(result: AvatarEditResult) {
    updateAccount.mutate(result, {
      onSuccess: () => {
        setEditing(false);
        toast.success("Photo saved");
      },
      onError: (err) => toast.error("Couldn't save your photo", err instanceof Error ? err.message : "Try again."),
    });
  }

  return (
    <>
      <div className="flex items-center gap-4">
        <Avatar src={resolved.isInitials ? null : resolved.src} name={sessionName || sessionEmail} size={80} />
        <Button
          type="button"
          variant="secondary"
          onClick={() => setEditing(true)}
          leadingIcon={<PencilSquareIcon className="h-4 w-4" />}
        >
          Change photo
        </Button>
      </div>

      <dl className="mt-5 border-t border-[var(--border-3)]">
        <InfoRow label="Name">{ownsOwnName ? <NameField initial={sessionName} /> : sessionName || "—"}</InfoRow>
        <InfoRow label="Email">{sessionEmail || "—"}</InfoRow>
        {profile ? <InfoRow label="Role">{roleLabel(profile.role)}</InfoRow> : null}
      </dl>

      <AvatarEditModal
        open={editing}
        onClose={() => setEditing(false)}
        name={sessionName}
        googleAvatarUrl={googleAvatarUrl}
        initialAvatarUrl={profile?.avatarUrl ?? ""}
        initialPosition={profile?.avatarPosition ?? ""}
        saving={updateAccount.isPending}
        onSave={handleSave}
      />
    </>
  );
}

/**
 * Change your own password.
 *
 * Rendered only for a role that can sign in with one. The current password is asked
 * for and verified server-side — being signed in is not proof of knowing it, and the
 * whole point of this card is that the first password arrived over Slack or email and
 * should not stay the password.
 */
function PasswordBody() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const tooShort = next.length > 0 && next.length < 8;
  const mismatch = confirm.length > 0 && next !== confirm;
  const ready = current.length > 0 && next.length >= 8 && next === confirm;

  async function submit() {
    setBusy(true);
    try {
      const res = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok) {
        toast.success("Password changed", "Use the new one next time you sign in.");
        setCurrent("");
        setNext("");
        setConfirm("");
      } else {
        toast.error("Couldn't change your password", json?.error ?? "Try again.");
      }
    } catch {
      toast.error("Couldn't change your password", "Couldn't reach the server. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="flex max-w-sm flex-col gap-3">
      <label className="space-y-1.5">
        <span className="app-field-label">Current password</span>
        <input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className="app-input w-full"
        />
      </label>
      <label className="space-y-1.5">
        <span className="app-field-label">New password</span>
        <input
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className="app-input w-full"
        />
        <span className={tooShort ? "block text-xs text-[var(--danger-500)]" : "block text-xs text-[var(--text-4)]"}>
          At least 8 characters.
        </span>
      </label>
      <label className="space-y-1.5">
        <span className="app-field-label">Confirm new password</span>
        <input
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && ready && !busy) void submit();
          }}
          className="app-input w-full"
        />
        {mismatch ? <span className="block text-xs text-[var(--danger-500)]">The two new passwords differ.</span> : null}
      </label>
      <div>
        <Button variant="primary" onClick={() => void submit()} disabled={!ready} loading={busy}>
          Change password
        </Button>
      </div>
    </div>
  );
}

/** An editable display name, for an account with no Google profile behind it. */
function NameField({ initial, labelled = false }: { initial: string; labelled?: boolean }) {
  const updateAccount = useUpdateAccount();
  const toast = useToast();
  const [value, setValue] = useState(initial);

  // Track the fetched value until the user starts typing, so the field fills in when
  // /api/account resolves rather than staying stuck on the empty first render.
  const [touched, setTouched] = useState(false);
  const shown = touched ? value : initial;

  const dirty = shown.trim().length > 0 && shown.trim() !== initial.trim();

  function save() {
    updateAccount.mutate(
      { name: shown.trim() },
      {
        onSuccess: () => toast.success("Name saved"),
        onError: (e) => toast.error("Couldn't save your name", e instanceof Error ? e.message : "Try again."),
      },
    );
  }

  return (
    <div className="space-y-1.5">
      {labelled ? <span className="app-field-label">Name</span> : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={shown}
          onChange={(e) => {
            setTouched(true);
            setValue(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && dirty) save();
          }}
          aria-label="Name"
          className="app-input min-w-0 flex-1 basis-48"
          placeholder="Your name"
        />
        <Button type="button" variant="secondary" onClick={save} disabled={!dirty} loading={updateAccount.isPending}>
          Save
        </Button>
      </div>
    </div>
  );
}

/** A plain label and value on a hairline: for what this page shows but doesn't edit. */
function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-[var(--border-3)] py-3 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-4">
      <dt className="text-sm text-[var(--text-3)]">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-[var(--text-1)]">{children}</dd>
    </div>
  );
}
