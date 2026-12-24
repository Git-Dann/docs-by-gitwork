/**
 * The one rule for "Pulse could not open this", and for when two scores can't be compared.
 *
 * A site behind a bot wall, or a repository Pulse has no access to, was never measured. It has no
 * score. It used to be stored and shown as 0/100, which reads as a terrible product. A product
 * that was read and scored 0 is a different thing and still shows 0.
 */

export type Unread = "site" | "repo";

/** Fails, or can't be answered, when Pulse never got to see the thing itself. */
const READABLE_CHECKS: Record<string, Unread> = { target_content_accessible: "site", repo_accessible: "repo" };
/** The reasons score-breakdown.ts gives. A cap also reaches 0 when a product has forty things to fix. */
const REPO_REASON = /repository could not be read/i;
const SITE_REASON = /not inspectable/i;

export function unreadFromChecks(checks: readonly { checkKey: string; status: string }[]): Unread | null {
  const hit = checks.filter((c) => READABLE_CHECKS[c.checkKey] && (c.status === "FAIL" || c.status === "INCONCLUSIVE"));
  if (hit.length === 0) return null;
  return hit.some((c) => c.checkKey === "repo_accessible") ? "repo" : "site";
}

export function unreadFromCaps(caps: unknown): Unread | null {
  if (!Array.isArray(caps)) return null;
  for (const c of caps as { cap?: unknown; reason?: unknown }[]) {
    if (c?.cap !== 0 || typeof c.reason !== "string") continue;
    if (REPO_REASON.test(c.reason)) return "repo";
    if (SITE_REASON.test(c.reason)) return "site";
  }
  return null;
}

/** For the lists, which have a scan's stored score and caps but not its checks. */
export function unreadFromStored(scan: { healthScore: number | null; inputType?: string | null; scoreVersion: string | null; capsApplied: unknown }): Unread | null {
  // The oldest scans kept no breakdown, and Pulse gave 0 only to what it could not open.
  if (scan.healthScore === 0 && !scan.scoreVersion && !scan.capsApplied) return scan.inputType === "GITHUB_REPO" ? "repo" : "site";
  return unreadFromCaps(scan.capsApplied);
}

/**
 * A competitor's score, or null when Pulse could not open its site. Older scans stored those as 0,
 * with the one or two checks a site that never opened has.
 */
export function rivalScore(c: { healthScore: number | null; checksPass: number; checksWarn: number; checksFail: number }): number | null {
  return c.healthScore === 0 && c.checksPass + c.checksWarn + c.checksFail <= 2 ? null : c.healthScore;
}

/** What stands where the score would be. */
export const UNREAD_WORDS: Record<Unread, string> = { site: "Couldn't open it", repo: "Couldn't read the code" };
export const UNREAD_WHY: Record<Unread, string> = {
  site: "Pulse couldn't open this site, so there is no score.",
  repo: "Pulse couldn't read this repository, so there is no score.",
};

/**
 * Whether two scores were worked out by different rules. A move between them is the rules
 * changing, not the product. Scans with no version recorded were scored by older rules still.
 */
export function scoringChanged(before: string | null | undefined, after: string | null | undefined): boolean {
  return (before ?? null) !== (after ?? null);
}
export const SCORING_CHANGED = "Scoring changed between these scans";
