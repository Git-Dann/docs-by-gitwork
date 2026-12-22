/**
 * Support access with consent (CLAUDE.md §420): the rules, pure, so the middleware (edge), the
 * server and the settings page read the same ones.
 *
 * A business's Super Admin grants Foundry support a look at the business for a while (24 hours,
 * 7 days, or up to 30 days). While a grant is live, a platform admin can open a SUPPORT VIEW: the
 * app as an Admin of that business would see it, with every write refused. It is never possible
 * for Gitwork's own workspace.
 */

/** The httpOnly cookie that carries a support view. Signed on the server; only its presence is read at the edge. */
export const SUPPORT_COOKIE = "foundry_support";

/** What a write gets while a support view is open. */
export const SUPPORT_READ_ONLY_MESSAGE = "Read-only support view";

/** The longest a business can grant access for. */
export const MAX_GRANT_DAYS = 30;

/** One audit entry per page per this long, so a support visit leaves a readable trail, not a flood. */
export const SUPPORT_PAGE_VIEW_THROTTLE_MS = 5 * 60 * 1000;

export const GRANT_CHOICES = ["24h", "7d", "custom"] as const;
export type GrantChoice = (typeof GRANT_CHOICES)[number];

export const GRANT_REASON_MAX = 300;

export class SupportAccessError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "SupportAccessError";
    this.status = status;
  }
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Pure: when a grant made `now` with this choice ends. A custom end is a date (`YYYY-MM-DD`, the
 * end of that day in UTC) or an ISO time, in the future and no more than 30 days away.
 */
export function grantExpiry(choice: GrantChoice, customUntil: string | null | undefined, now: Date): Date {
  if (choice === "24h") return new Date(now.getTime() + DAY);
  if (choice === "7d") return new Date(now.getTime() + 7 * DAY);
  const v = (customUntil ?? "").trim();
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T23:59:59.999Z`) : Date.parse(v);
  if (!Number.isFinite(t)) throw new SupportAccessError("Choose the day access ends.");
  if (t <= now.getTime()) throw new SupportAccessError("Access has to end in the future.");
  if (t > now.getTime() + MAX_GRANT_DAYS * DAY) throw new SupportAccessError(`Access can last ${MAX_GRANT_DAYS} days at most.`);
  return new Date(t);
}

/** Pure: is a grant live at `now`? */
export function grantIsLive(grant: { expiresAt: Date | string; revokedAt: Date | string | null }, now: Date): boolean {
  return !grant.revokedAt && new Date(grant.expiresAt).getTime() > now.getTime();
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * API paths a support view may still call with a write: the support view's own controls (leave,
 * the page-view log, the status check) and signing in and out. Segment-anchored.
 */
export const SUPPORT_VIEW_WRITE_PREFIXES = ["/api/help/session", "/api/auth"] as const;

/**
 * Pure: may a request with a support view open go ahead? Reads always; writes only to the paths
 * above. Used by the middleware for every /api request that carries the cookie, and again by
 * requireAuthedUser, so a route that resolves its caller another way is still covered.
 */
export function supportViewAllows(method: string, pathname: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  return SUPPORT_VIEW_WRITE_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

/** Pure: "14:30" in the UK for the banner, with the day in front when it isn't today. */
export function supportEndsLabel(expiresAt: Date | string, now: Date = new Date()): string {
  const end = new Date(expiresAt);
  const zone = "Europe/London";
  const time = end.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone });
  const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: zone });
  return day(end) === day(now) ? time : `${day(end)}, ${time}`;
}
