"use client";

/** A tool's own logo on the neutral tile, or an outline icon for the two that aren't a tool (§443). */

import { RssIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { PlatformMark } from "@/lib/platform-icons";
import { providerInfo, type IntegrationProviderId } from "@/lib/integrations/providers";

export function ProviderMark({ provider }: { provider: IntegrationProviderId }) {
  const info = providerInfo(provider);
  const Icon = provider === "AI" ? SparklesIcon : RssIcon;
  return (
    <span className="inline-flex shrink-0" role="img" aria-label={info.label} title={info.label}>
      {info.site ? (
        <PlatformMark url={info.site} size="sm" />
      ) : (
        <span className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-1)] text-[var(--text-3)]">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      )}
    </span>
  );
}
