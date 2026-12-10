/**
 * The logo at the top of a public token page (sign, onboarding, connect) (CLAUDE.md §271).
 *
 * Gitwork: the Foundry lockup with its "Foundry by Gitwork" alt, exactly as these pages had it.
 * Another business: its own light logo when it has one, else the plain Foundry lockup.
 */

import type { WorkspaceIdentity } from "@/lib/workspace-identity";

export function PublicBrandLogo({
  identity,
  className,
  src = "/foundry-logo.png",
}: {
  identity: WorkspaceIdentity;
  className: string;
  /** The Foundry asset this page always used. */
  src?: string;
}) {
  if (identity.isGitwork) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="Foundry by Gitwork" className={className} />;
  }
  if (identity.logoLightUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={identity.logoLightUrl} alt={identity.companyName} className={`${className} max-w-[200px] object-contain`} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="Foundry" className={className} />;
}
