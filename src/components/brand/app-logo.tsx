"use client";

/**
 * The logo in the app chrome (CLAUDE.md §271). Gitwork, or a business with no logo: Foundry's,
 * rendered exactly as AppShell always rendered it. A business with a logo: theirs, with the dark
 * version in dark mode when they uploaded one.
 */

import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";

export function AppLogo({ size = "h-8" }: { size?: "h-8" | "h-7" }) {
  const identity = useWorkspaceIdentity();
  if (!identity.logoLightUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src="/foundry-logo.svg" alt="Foundry" width={245} height={64} className={`${size} w-auto dark:brightness-0 dark:invert`} />;
  }
  const dark = identity.logoDarkUrl;
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={identity.logoLightUrl}
        alt={identity.companyName}
        className={`${size} w-auto max-w-[180px] object-contain${dark ? " dark:hidden" : ""}`}
      />
      {dark ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={dark} alt={identity.companyName} className={`hidden ${size} w-auto max-w-[180px] object-contain dark:block`} />
      ) : null}
    </>
  );
}
