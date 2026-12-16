"use client";

// A role's HQ dashboard (§381), on Settings → Roles. Super Admin only, like the page.
//
// Pick what the role's dashboard shows, top to bottom, and whether it's grouped into tabs, and
// lock on what everyone holding it must keep (§382). It only arranges: someone still sees only
// what their permissions allow, and a block this role can't use is marked so nobody expects it
// to appear. The editor itself is shared with each person's own (dashboard-editor-dialog.tsx).

import { useMemo } from "react";
import { DashboardEditorDialog } from "@/components/dashboard/dashboard-editor-dialog";
import { updateRoleDashboard, type WorkspaceRoleRow } from "@/lib/api";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import { hqPresetFor } from "@/lib/hq-tiles";
import { HQ_BLOCK_IDS, defaultLayout, roleCanSeeBlock, sameLayout, type HqBlockId, type HqLayout } from "@/lib/hq-layout";
import { isAtLeast } from "@/types/auth";

/** Blocks a business can put on a dashboard today. Care's screens are hidden (§277). */
const OFFERED: readonly HqBlockId[] = HQ_BLOCK_IDS.filter((b) => b !== "care" || CARE_UI_VISIBLE);

export function RoleDashboardDialog({
  role,
  permissions,
  current,
  onClose,
  onSaved,
}: {
  role: WorkspaceRoleRow;
  /** What the role can do (its matrix column, or the custom role's own list). */
  permissions: readonly string[];
  /** The role's saved layout, or null when it's on Foundry's default. */
  current: HqLayout | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const isAdmin = isAtLeast(role.level, "ADMIN");
  const fallback = useMemo(() => {
    const d = defaultLayout(hqPresetFor({ role: role.level, permissions, isExternal: false }));
    return { ...d, blocks: d.blocks.filter((b) => OFFERED.includes(b)) };
  }, [role.level, permissions]);

  return (
    <DashboardEditorDialog
      title={`${role.label}'s dashboard`}
      dataAttr={["role-dashboard", role.key]}
      intro={
        <>
          What everyone with this role sees on HQ, top to bottom. Each person can rearrange their own, except what you lock
          on. It only arranges: nobody sees something their access doesn&rsquo;t allow.
          {current ? null : " This role is on Foundry's dashboard for its kind of work; change anything to make it its own."}
        </>
      }
      start={current ?? fallback}
      offered={OFFERED}
      lockMode="edit"
      hintFor={(id, shown) =>
        roleCanSeeBlock(id, permissions, isAdmin)
          ? null
          : shown
            ? "This role can't see it yet. Give it that under Access on the role's row for it to appear."
            : "This role can't see it yet."
      }
      // Saving the default unchanged would only pin it, so later improvements stopped reaching it.
      isUnchanged={(draft) => (current ? sameLayout(current, draft) : sameLayout(fallback, draft))}
      reset={
        current
          ? {
              label: "Use Foundry’s dashboard",
              run: async () => {
                await updateRoleDashboard(role.key, null);
                await onSaved(`${role.label} is back on Foundry's dashboard`);
              },
            }
          : undefined
      }
      onSave={async (draft) => {
        await updateRoleDashboard(role.key, draft);
        await onSaved(`${role.label}'s dashboard saved`);
      }}
      onClose={onClose}
    />
  );
}
