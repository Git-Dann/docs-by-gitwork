// What the Handbook's screens and its server share. No Prisma here: the editor imports it in the
// browser.

/** Where an article goes when its section is left blank. */
export const DEFAULT_HANDBOOK_CATEGORY = "General";

/** The editor's section suggestions. Any other name works too: the library lists what's in use. */
export const HANDBOOK_CATEGORY_SUGGESTIONS: readonly string[] = [
  "Getting Started",
  "Standards",
  "Process",
  "Release & Deploys",
  "Frontend",
  "Backend",
  "Security",
  "Git & Workflow",
  "Design System",
  "Languages",
  "Playbooks",
];

/** The longest each field can be. The editor stops at these and the API refuses past them. */
export const HANDBOOK_LIMITS = { title: 160, summary: 400, category: 60 } as const;

/** About 200 words a minute, at least 1 for anything written, null for an empty article. */
export function estimateReadMinutes(content: string): number | null {
  const words = content.trim().split(/\s+/).filter(Boolean).length;
  return words === 0 ? null : Math.max(1, Math.round(words / 200));
}
