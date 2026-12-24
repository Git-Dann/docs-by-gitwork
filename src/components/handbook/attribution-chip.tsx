"use client";

import { LightBulbIcon } from "@heroicons/react/24/outline";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";

/**
 * A small credit chip for attributing an idea to a member of the team. Reusable — drop it wherever a
 * feature or surface came from someone's suggestion. On brand (blue family), tasteful, not shouty.
 * Only Gitwork sees it: to any other business the name is a stranger's.
 */
export function AttributionChip({ name, label = "Idea by" }: { name: string; label?: string }) {
  const { isGitwork } = useWorkspaceIdentity();
  if (!isGitwork) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--brand-200)] bg-[var(--surface-brand-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--brand-700)]"
      title={`${label} ${name}`}
    >
      <LightBulbIcon className="h-3.5 w-3.5" />
      <span className="text-[var(--text-3)]">{label}</span>
      <span>{name}</span>
    </span>
  );
}
