"use client";

/**
 * Settings → Profile for someone with a Staff record: the same banner as the top of their own
 * profile, so the basics are done here (photo, public page, and name and password for a
 * password sign-in) and "Edit your full profile" goes to the rest (personal details,
 * documents, time off). One place owns each thing; this only shows the banner from it.
 *
 * No record yet (HR hasn't set one up), or it couldn't load: the plain row that links to Me,
 * where a record can be set up.
 */
import Link from "next/link";
import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { ProfileBanner, useProfileEditing } from "@/components/staff/profile-banner";
import { useMyStaffRecord, useStaffProfile } from "@/hooks/use-hr";
import { useAccount } from "@/hooks/use-account";
import { resolveAvatar } from "@/lib/avatar";
import { Avatar } from "@/components/ui/avatar";

const FULL_PROFILE_HREF = "/app/backstage?area=me";

export function SettingsProfile() {
  const me = useMyStaffRecord();
  const recordId = me.data?.recordId ?? null;
  if (me.isPending) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  if (!recordId) return <ProfileLinkRow />;
  return <OwnBanner recordId={recordId} />;
}

function OwnBanner({ recordId }: { recordId: string }) {
  const profile = useStaffProfile(recordId);
  const account = useAccount().data;
  const [editing, setEditing] = useProfileEditing();
  if (profile.isPending) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  if (profile.isError || !profile.data) return <ProfileLinkRow />;
  const p = profile.data;
  const displayName = p.name || account?.name || "";
  return (
    <ProfileBanner
      profile={p}
      displayName={displayName}
      self
      editing={editing}
      onEditing={setEditing}
      actions={
        <Link href={FULL_PROFILE_HREF} className="app-button app-button-primary app-button-sm inline-flex items-center gap-1.5">
          Edit your full profile
          <ArrowRightIcon aria-hidden className="h-4 w-4" />
        </Link>
      }
    />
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
    <div className="flex flex-wrap items-center gap-4 rounded-[12px] border border-[var(--border-1)] bg-[var(--surface-0)] p-5">
      <Avatar src={avatar.isInitials ? null : avatar.src} name={name || email} size={56} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-[var(--text-1)]">{name || "—"}</p>
        <p className="truncate text-sm text-[var(--text-3)]">{email}</p>
      </div>
      <Link href={FULL_PROFILE_HREF} className="app-button app-button-primary app-button-sm shrink-0">
        Edit your full profile
      </Link>
    </div>
  );
}
