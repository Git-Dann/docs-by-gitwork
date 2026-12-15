/**
 * Dispatch's own page (§371): its settings and AI spend, its knowledge base, its library and Tune
 * Dispatch. They were four tabs on a Settings row (§250) until Dec 2026; now they are one page at
 * /app/dispatch, reached from the Settings rail, the AI spend card, the Dispatch panel and ⌘K.
 *
 * Pure, so the page, the Settings rail, Needs you and the tests read one list. Super Admins only,
 * as the Settings row was: the page checks the role live, and every /api/dispatch route it calls
 * checks again.
 *
 * ⚠️ The old Settings URLs still land: `next.config.ts` redirects each one here with its query
 * string (LEGACY_DISPATCH_SETTINGS below is the map; a test keeps the two in step). Slack messages,
 * Needs you snoozes and bookmarks made before the move all hold those URLs.
 */

export type DispatchTab = "settings" | "knowledge" | "library" | "tuning";

export interface DispatchTabDef {
  id: DispatchTab;
  /** The tab's label on the page. */
  label: string;
  href: string;
  /** The line under the page title while this tab is open. */
  subtitle: string;
}

export const DISPATCH_HOME = "/app/dispatch";

export const DISPATCH_TABS: readonly DispatchTabDef[] = [
  {
    id: "settings",
    label: "Settings",
    href: DISPATCH_HOME,
    subtitle: "Switch the assistant on for the team, and keep an eye on AI spend.",
  },
  {
    id: "knowledge",
    label: "Knowledge base",
    href: `${DISPATCH_HOME}/knowledge`,
    subtitle: "What Dispatch can read, whether it's working, and what to connect.",
  },
  {
    id: "library",
    label: "Library",
    href: `${DISPATCH_HOME}/library`,
    subtitle: "Files Dispatch can read and quote, and who it reads them for.",
  },
  {
    id: "tuning",
    label: "Tuning",
    href: `${DISPATCH_HOME}/tuning`,
    subtitle: "Rated answers, your words and rules, approved answers and tests. Nothing goes live until you publish.",
  },
];

/** Where a tab lives. */
export function dispatchHref(tab: DispatchTab): string {
  return DISPATCH_TABS.find((t) => t.id === tab)!.href;
}

/**
 * The tab an /app/dispatch/[[...tab]] URL opens, or null for one that doesn't exist (the page
 * 404s). The Settings tab is the bare /app/dispatch; `/app/dispatch/settings` is not a second
 * address for it.
 */
export function dispatchTabFor(segments: readonly string[] | undefined): DispatchTab | null {
  if (!segments || segments.length === 0) return "settings";
  if (segments.length > 1) return null;
  const found = DISPATCH_TABS.find((t) => t.id !== "settings" && t.id === segments[0]);
  return found ? found.id : null;
}

/** The old Settings sections, and where each one went. Mirrored in next.config.ts's redirects. */
export const LEGACY_DISPATCH_SETTINGS: Readonly<Record<string, string>> = {
  "/app/settings/dispatch": DISPATCH_HOME,
  "/app/settings/knowledge": `${DISPATCH_HOME}/knowledge`,
  "/app/settings/library": `${DISPATCH_HOME}/library`,
  "/app/settings/tuning": `${DISPATCH_HOME}/tuning`,
};

/** Tune Dispatch's inner tabs, which a link can open on with `?view=` (e.g. Needs you's failing tests). */
export const TUNING_VIEWS = ["audit", "vocabulary", "rules", "approved", "tests"] as const;
export type TuningView = (typeof TUNING_VIEWS)[number];

/** A `?view=` value as a Tune Dispatch tab, or undefined for anything else (the audit opens). */
export function tuningViewFrom(value: string | string[] | undefined): TuningView | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return (TUNING_VIEWS as readonly string[]).includes(v ?? "") ? (v as TuningView) : undefined;
}
