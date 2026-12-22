"use client";

/**
 * Settings → Privacy & data → Delete this business (CLAUDE.md §420). A business's own Super Admin
 * asks for it to be deleted: it is suspended at once, its subscription cancelled, its owner emailed
 * a link to download everything, and it is deleted 30 days later unless Foundry support restores
 * it. Never shown for Gitwork's own workspace; the server refuses it too.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/settings-card";
import { DeletionExplainer, TypedConfirm } from "@/components/platform/scheduled-deletion";
import { DELETION_GRACE_DAYS } from "@/lib/business-rules";
import { useRequestOwnDeletion } from "@/hooks/use-business";

export function DeleteBusiness({ slug }: { slug: string }) {
  const request = useRequestOwnDeletion();
  const [asking, setAsking] = useState(false);

  return (
    <SettingsCard title="Delete this business" tone="danger" description={`Deleted for good after ${DELETION_GRACE_DAYS} days. Until then, Foundry support can restore it.`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-[13px] leading-relaxed text-[var(--text-2)]">
          Everyone loses access straight away. The owner is emailed a link to download everything first.
        </p>
        <Button type="button" variant="danger" size="sm" onClick={() => setAsking(true)}>
          Delete business
        </Button>
      </div>
      <TypedConfirm
        open={asking}
        title="Delete this business"
        slug={slug}
        action="Delete business"
        pending={request.isPending}
        error={request.error}
        onClose={() => {
          request.reset();
          setAsking(false);
        }}
        onConfirm={(typed) =>
          request.mutate(typed, {
            // The business is suspended now, so the app shows the suspended screen with the date.
            onSuccess: () => window.location.assign("/app"),
          })
        }
      >
        <DeletionExplainer name="This business" />
      </TypedConfirm>
    </SettingsCard>
  );
}
