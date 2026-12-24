"use client";

/**
 * A person's profile inside Foundry: the same parts, drawn by the same components, as the page
 * visitors see at /u/<handle> (profile-sections.tsx), each with its Edit link and what's still
 * empty offered as Add buttons. What you see here is what "View" opens.
 */
import type { PublicProfile } from "@/server/public-profile";
import type { ProfileEditTarget } from "@/lib/public-profile";
import { AddToProfile, Card, Highlights, LinksCard, ProfileSections, WorkedWith } from "@/components/profile/profile-sections";

export function ProfilePageContent({ page, self, onEdit }: { page: PublicProfile; self: boolean; onEdit: (target: ProfileEditTarget) => void }) {
  const edit = { open: onEdit };
  const aside = page.links.length > 0 || page.extras.clients.length > 0;
  return (
    <div className={aside ? "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]" : ""} data-profile-page>
      <div className="min-w-0 space-y-4">
        {/* Nobody can add someone else's photo, so an Admin isn't offered it. */}
        <AddToProfile p={page} edit={edit} photo={self ? undefined : true} />
        {page.extras.highlights.length ? (
          <Card title="Headline numbers" step={1} edit={edit} target="numbers">
            <Highlights items={page.extras.highlights} />
          </Card>
        ) : null}
        <ProfileSections p={page} edit={edit} />
      </div>
      {aside ? (
        <div className="min-w-0 space-y-4">
          <LinksCard p={page} step={2} edit={edit} />
          <WorkedWith clients={page.extras.clients} step={3} edit={edit} />
        </div>
      ) : null}
    </div>
  );
}
