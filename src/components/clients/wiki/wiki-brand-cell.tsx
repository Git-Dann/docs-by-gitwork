"use client";

import { AppLogo } from "@/components/brand/app-logo";

/**
 * The wiki's top-left logo cell, the same idea as the app's own (app-shell.tsx): the Foundry
 * logo above the sidebar, as wide as the sidebar column, so the divider runs straight down from
 * the header into the sidebar and both read as one frame. Used by the team's wiki and the
 * client's link.
 *
 * ⚠️ The width is the sidebar column's: `px-2` either side of the sidebar's `md:w-[248px]`, plus
 * its 1px `md:border-r` = 265px. Change one, change the other, or the divider breaks at the header.
 *
 * The logo is the workspace's (§271): Foundry's for Gitwork, exactly as before, and for a business
 * with no logo; its own otherwise. The client's link is wrapped in the wiki's workspace identity.
 */
export function WikiBrandCell({ sidebar = true }: { sidebar?: boolean }) {
  // With no sidebar below (a link shared for one section), there is no column to line up with.
  return (
    <div
      className={
        sidebar
          ? "hidden w-[265px] shrink-0 items-center border-r border-[var(--border-1)] px-5 md:flex"
          : "hidden shrink-0 items-center px-5 md:flex md:px-8"
      }
    >
      <AppLogo size="h-7" />
    </div>
  );
}
