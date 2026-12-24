"use client";

/**
 * The top of a person's Staff profile: one full-width banner in their own card colours, holding
 * everything that used to be said three times (a header, an Account card and a Public profile
 * card). Photo, name and role; the actions for this record; and, where the viewer can see it,
 * the public page's status, link and how complete it is.
 *
 * Hiding a live page is deliberately not a button: it sits in the ⋯ menu and asks first, so a
 * page people are already sharing never goes dark from a stray click.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowTopRightOnSquareIcon, LinkIcon, PencilSquareIcon, PlusIcon, RectangleStackIcon } from "@heroicons/react/24/outline";
import { copyDocCard } from "@/lib/doc-card";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { BannerTile, ProfileBannerShell, type BannerMenuItem } from "@/components/profile/profile-banner-shell";
import { AccountEditors, useOwnsPassword } from "@/components/account-settings-panel";
import { PublicProfileEditor, pageUrl, toDraft } from "@/components/staff/public-profile-card";
import { usePublicProfile, useSavePublicProfile } from "@/hooks/use-staff";
import type { StaffProfile } from "@/lib/hr";
import { isProfileEditTarget, type ProfileEditTarget } from "@/lib/public-profile";

/**
 * What's being edited on a profile, if anything. The page holding the banner owns it, so an Edit
 * or Add anywhere on that page opens the same dialogs the banner does. With `fromLink`, an address
 * ending `&edit=skills` (every Edit on the public page) opens there; the address is then tidied so
 * a reload doesn't open it again.
 */
export function useProfileEditing({ fromLink = false }: { fromLink?: boolean } = {}) {
  const [editing, setEditing] = useState<ProfileEditTarget | null>(null);
  useEffect(() => {
    if (!fromLink) return;
    const url = new URL(window.location.href);
    const wanted = url.searchParams.get("edit");
    if (!isProfileEditTarget(wanted)) return;
    setEditing(wanted);
    url.searchParams.delete("edit");
    window.history.replaceState(window.history.state, "", url);
  }, [fromLink]);
  return [editing, setEditing] as const;
}

export function ProfileBanner({
  profile: p,
  displayName,
  self,
  actions,
  extraMenu = [],
  editing,
  onEditing,
  gapsBelow = false,
}: {
  profile: StaffProfile;
  displayName: string;
  /** Your own profile: you can change your photo (and name and password, for a password sign-in). */
  self: boolean;
  /** Restore, when the viewer may. */
  actions?: ReactNode;
  /** Archive, "Same person as…" and Delete: rare, so they live in the ⋯ menu. */
  extraMenu?: BannerMenuItem[];
  /** From `useProfileEditing`, held by the page. */
  editing: ProfileEditTarget | null;
  onEditing: (target: ProfileEditTarget | null) => void;
  /** The page underneath is already offering what's missing, so the banner only counts it. */
  gapsBelow?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const ownsPassword = useOwnsPassword();
  // Your own page, or someone else's when an Admin may edit it (canEditPublicPage).
  const publicAccess = self || (p.canEditPublicProfile && Boolean(p.memberId));
  const recordId = self ? null : p.recordId;
  const pub = usePublicProfile(recordId, { enabled: publicAccess });
  const save = useSavePublicProfile(recordId);
  const pp = publicAccess ? (pub.data ?? null) : null;
  const first = displayName.trim().split(/\s+/)[0] || "they";

  const [account, setAccount] = useState(false);
  const [confirmHide, setConfirmHide] = useState(false);

  // Somebody who can edit the page sees what's on it, word for word; anyone else, the directory.
  const page = pp?.page ?? null;
  const headline = page ? page.headline : [p.jobTitle, p.department].filter(Boolean).join(" · ");
  const facts = page ? [page.company, page.location, page.yearsExperience ? `${page.yearsExperience}+ years' experience` : null].filter(Boolean).join(" · ") : "";
  // Nobody can put up someone else's photo for them.
  const todo = (pp?.completeness.todo ?? []).filter((t) => self || t.target !== "photo");
  const slug = pp ? pp.slug || pp.suggestedSlug : "";
  const url = pp ? pageUrl(slug) : "";
  const canHide = Boolean(pp?.enabled);

  async function setEnabled(enabled: boolean) {
    if (!pp) return;
    try {
      await save.mutateAsync({ ...toDraft(pp), enabled });
      toast.success(enabled ? "Your profile is live" : self ? "Your page is hidden" : `${first}'s page is hidden`);
      setConfirmHide(false);
    } catch (e) {
      toast.error("Couldn't change the page", e instanceof Error ? e.message : "Try again.");
    }
  }

  // Their page while it's live (yours or theirs as you edit it, else what the record says), so
  // anyone attributing work to them can paste their doc card into a document.
  const liveSlug = pp ? (pp.enabled ? slug : null) : p.publicSlug;
  async function copyCard() {
    if (!liveSlug) return;
    const origin = window.location.origin;
    try {
      await copyDocCard({
        name: displayName,
        position: p.jobTitle?.trim() || null,
        pageUrl: `${origin}/u/${liveSlug}`,
        imageUrl: `${origin}/u/${liveSlug}/doc-card`,
      });
      toast.success("Doc card copied", "Paste it into a Google Doc.");
    } catch {
      toast.error("Couldn't copy the doc card", "Your browser blocked the clipboard. Try again.");
    }
  }

  const menu: BannerMenuItem[] = [];
  if (self) menu.push({ label: "Change photo", onClick: () => onEditing("photo") });
  if (self && ownsPassword) menu.push({ label: "Name and password", onClick: () => setAccount(true) });
  if (canHide) menu.push({ label: self ? "Hide my page…" : "Hide page…", onClick: () => setConfirmHide(true), danger: true });
  menu.push(...extraMenu);

  return (
    <>
      <ProfileBannerShell
        card={pp?.card ?? null}
        avatarUrl={p.avatarUrl}
        name={displayName}
        subtitle={
          <>
            <p className="text-[15px] leading-6 text-[var(--text-2)] [overflow-wrap:anywhere]">
              {headline || "No job title yet"}
              {(page?.pronouns ?? p.pronouns) ? <span className="ml-1.5 text-[13px] text-[var(--text-4)]">({page?.pronouns ?? p.pronouns})</span> : null}
            </p>
            {facts ? <p className="mt-0.5 text-[13px]">{facts}</p> : null}
            {page?.bio ? <p className="mt-2 max-w-[62ch] text-[14px] leading-6 text-[var(--text-2)] [overflow-wrap:anywhere]">{page.bio}</p> : null}
          </>
        }
        onChangePhoto={self ? () => onEditing("photo") : undefined}
        actions={
          <>
            {liveSlug ? (
              <button type="button" className="app-button app-button-secondary app-button-sm inline-flex items-center gap-1.5" onClick={() => void copyCard()}>
                <RectangleStackIcon aria-hidden className="h-4 w-4" />
                Copy doc card
              </button>
            ) : null}
            {pp ? (
              <button type="button" className="app-button app-button-secondary app-button-sm inline-flex items-center gap-1.5" onClick={() => onEditing("intro")}>
                <PencilSquareIcon aria-hidden className="h-4 w-4" />
                {self ? "Edit profile" : "Edit page"}
              </button>
            ) : null}
            {actions}
          </>
        }
        menu={menu}
      >
        {pp ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BannerTile
              label="Public page"
              status={
                <>
                  <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${pp.enabled ? "bg-[var(--success-500)]" : "bg-[var(--text-4)]"}`} />
                  {pp.enabled ? "Live" : "Off"}
                </>
              }
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-[var(--text-1)]" title={url}>
                  /u/{slug}
                </span>
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                  onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Link copied"))}
                >
                  <LinkIcon aria-hidden className="h-4 w-4" />
                  Copy
                </button>
                {pp.enabled ? (
                  <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--brand-700)] hover:underline">
                    View <ArrowTopRightOnSquareIcon aria-hidden className="h-3.5 w-3.5" />
                  </a>
                ) : self ? (
                  <button type="button" className="app-button app-button-primary app-button-sm shrink-0" disabled={save.isPending} onClick={() => void setEnabled(true)}>
                    Publish
                  </button>
                ) : null}
              </div>
              {!pp.enabled && !self ? <p className="mt-1.5 text-[12px] text-[var(--text-4)]">Only {first} can publish it.</p> : null}
            </BannerTile>
            <BannerTile label="Profile" status={`${pp.completeness.percent}% complete`}>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-2,var(--border-1))]">
                <div className="h-full rounded-full bg-[var(--brand-600)] transition-[width] duration-500" style={{ width: `${pp.completeness.percent}%` }} />
              </div>
              {todo.length && gapsBelow ? (
                <p className="mt-2.5 text-[12px] text-[var(--text-3)]">
                  {todo.length} {todo.length === 1 ? "thing" : "things"} left to add.
                </p>
              ) : todo.length ? (
                <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Still to add">
                  {todo.map((t) => (
                    <li key={t.add}>
                      <button
                        type="button"
                        aria-label={`Add ${t.add.toLowerCase()}`}
                        onClick={() => onEditing(t.target)}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-[6px] border border-dashed border-[var(--border-3)] px-2 text-[12px] font-medium text-[var(--text-2)] transition hover:border-[var(--brand-500)] hover:text-[var(--brand-700)]"
                      >
                        <PlusIcon aria-hidden className="h-3.5 w-3.5" />
                        {t.add}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[12px] text-[var(--text-3)]">Everything is filled in.</p>
              )}
            </BannerTile>
          </div>
        ) : null}
      </ProfileBannerShell>

      {editing && editing !== "photo" && pp ? (
        <PublicProfileEditor profile={pp} recordId={recordId} staffRecordId={p.recordId} theirs={!self} first={first} section={editing} onClose={() => onEditing(null)} />
      ) : null}

      {self ? (
        <AccountEditors
          photoOpen={editing === "photo"}
          onPhotoClose={() => onEditing(null)}
          detailsOpen={account}
          onDetailsClose={() => setAccount(false)}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ["staff", "profile", p.recordId] });
            void qc.invalidateQueries({ queryKey: ["staff", "public-profile"] });
          }}
        />
      ) : null}

      <Modal open={confirmHide} onClose={() => setConfirmHide(false)} title="HIDE PAGE" panelClassName="w-full max-w-md">
        <div className="space-y-4 p-5">
          <p className="text-[14px] leading-6 text-[var(--text-2)]">
            {self ? "Hide your public page?" : `Hide ${first}'s public page?`} Anyone who opens{" "}
            <span className="font-mono text-[13px]">/u/{slug}</span> will find nothing there until{" "}
            {self ? "you publish it" : `${first} publishes it`} again. Nothing on it is deleted.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setConfirmHide(false)} disabled={save.isPending}>
              Keep it live
            </button>
            <button type="button" className="app-button app-button-danger app-button-sm" onClick={() => void setEnabled(false)} disabled={save.isPending}>
              {save.isPending ? "Hiding…" : "Hide page"}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
