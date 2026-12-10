/**
 * Which client a Meet call belongs to, for Scribe's automatic pass (CLAUDE.md §218).
 *
 * It matched on attendee email DOMAIN only (the client's website and primary contact), so a call
 * with Fellas Loaded's people on Gmail, or titled "Fellas x Gitwork", matched nothing and its
 * notes never reached Scribe: 28 Gemini notes for Fellas and 19 for Kernel, none in Scribe
 * (Dec 2026). Now, strongest first, and the first that names exactly one client wins:
 *
 *   1. an attendee IS one of the client's people (primary contact, invoice email, a wiki login):
 *      this is what catches someone on Gmail;
 *   2. an attendee is on one of the client's domains (website, primary contact, the CRM's extra
 *      domains);
 *   3. the title names the client ("Fellas Loaded x Gitwork", "afterdesk catch-up");
 *   4. the title has the client's distinctive first word ("Fellas x Gitwork - Sprint review").
 *
 * Two clients at the same level is ambiguous: nothing is guessed, and the call is reported as
 * unattributed. ⚠️ Gitwork is itself a client (its own wiki), and every "Client x Gitwork" title
 * names it, so the house client is never picked from a title: "Kernel x Gitwork" is Kernel's, and
 * "Gitwork standup" stays out of Scribe as it always has (internal calls aren't summarised). Our
 * own addresses never identify anyone, so the house client is never picked automatically at all.
 */

/** Domains that never identify a client: free mail, and our own. */
export const NON_CLIENT_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com",
  "yahoo.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com",
  "gitwork.co.uk",
]);
/** Ours. A client on these is the house client (Gitwork's own wiki). */
export const OWN_DOMAINS: ReadonlySet<string> = new Set(["gitwork.co.uk"]);

/** First words too common in a meeting title to stand for a client on their own. */
const COMMON_WORDS = new Set([
  "after", "about", "agency", "app", "apps", "check", "client", "daily", "design", "digital",
  "group", "intro", "kick", "labs", "meeting", "monthly", "planning", "product", "project",
  "review", "sprint", "studio", "studios", "team", "tech", "weekly", "working",
]);

export interface AttributionClient {
  id: string;
  name: string;
  slug: string;
  website: string | null;
  primaryContactEmail: string | null;
  invoiceEmail?: string | null;
  crmEmailDomains?: readonly string[];
  /** The client's own people who sign in to their wiki. */
  peopleEmails?: readonly string[];
}

export type AttributionReason = "person" | "domain" | "title" | "titleWord";

export function emailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at === -1) return null;
  const d = email.slice(at + 1).trim().toLowerCase();
  return d || null;
}

export function urlDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url.includes("://") ? url : `https://${url}`).hostname.toLowerCase();
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Lowercase, letters and digits only: "After Desk" and "AfterDesk" are one name. */
export function condense(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** The client's own domains: never a free-mail or Gitwork one. */
export function clientDomains(c: AttributionClient): string[] {
  const all = [urlDomain(c.website), emailDomain(c.primaryContactEmail), emailDomain(c.invoiceEmail), ...(c.crmEmailDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, ""))];
  return [...new Set(all.filter((d): d is string => !!d && !NON_CLIENT_DOMAINS.has(d)))];
}

function isHouse(c: AttributionClient, own: ReadonlySet<string> = OWN_DOMAINS): boolean {
  const d = urlDomain(c.website) ?? emailDomain(c.primaryContactEmail);
  return (d !== null && own.has(d)) || condense(c.slug) === "gitwork";
}

/** The first word of a multi-word name, when it is distinctive enough to stand alone. */
function firstWord(name: string): string | null {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length < 2) return null;
  const w = words[0];
  return w.length >= 5 && !COMMON_WORDS.has(w) ? w : null;
}

/** The one client a level names, or "ambiguous" when it names more than one. */
function one(ids: string[]): string | null | "ambiguous" {
  const set = [...new Set(ids)];
  if (set.length === 1) return set[0];
  return set.length ? "ambiguous" : null;
}

type Level = [AttributionReason, (c: AttributionClient) => boolean, boolean];

/** The four tests, strongest first; the boolean marks the title ones (never the house client). */
function levels(
  call: { attendees: readonly string[]; title: string | null | undefined },
  own: ReadonlySet<string> = OWN_DOMAINS,
): Level[] {
  const attendees = call.attendees.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@"));
  // Our own people never identify a client, at any level.
  const outside = attendees.filter((e) => !own.has(emailDomain(e) ?? ""));
  const condensedTitle = condense(call.title ?? "");
  const titleWords = (call.title ?? "").toLowerCase().split(/[^a-z0-9]+/);
  return [
    [
      "person",
      (c) => {
        const mine = [c.primaryContactEmail, c.invoiceEmail, ...(c.peopleEmails ?? [])].filter(Boolean).map((e) => e!.trim().toLowerCase());
        return outside.some((e) => mine.includes(e));
      },
      false,
    ],
    [
      "domain",
      (c) => {
        const mine = clientDomains(c);
        return outside.some((e) => mine.includes(emailDomain(e) ?? ""));
      },
      false,
    ],
    ["title", (c) => [condense(c.name), condense(c.slug)].some((k) => k.length >= 3 && condensedTitle.includes(k)), true],
    [
      "titleWord",
      (c) => {
        const w = firstWord(c.name);
        return w !== null && titleWords.includes(w);
      },
      true,
    ],
  ];
}

/** Does this call involve this client, by any of the four tests? For one client's own page. */
export function callInvolvesClient(
  call: { attendees: readonly string[]; title: string | null | undefined },
  client: AttributionClient,
): boolean {
  return levels(call).some(([, test, byTitle]) => !(byTitle && isHouse(client)) && test(client));
}

export function attributeMeeting(
  call: { attendees: readonly string[]; title: string | null | undefined },
  clients: readonly AttributionClient[],
  /** The workspace's own domains; Gitwork's by default. Another business passes its own (§270). */
  ownDomains?: readonly string[],
): { clientId: string; reason: AttributionReason } | null {
  const own = ownDomains ? new Set(ownDomains) : OWN_DOMAINS;
  for (const [reason, test, byTitle] of levels(call, own)) {
    const picked = one(clients.filter((c) => !(byTitle && isHouse(c, own)) && test(c)).map((c) => c.id));
    if (picked === "ambiguous") return null;
    if (picked) return { clientId: picked, reason };
  }
  return null;
}

/** How far back the automatic pass looks: two days, catching a transcript that was late. */
export const SCRIBE_LOOKBACK_DAYS = 2;
const SCRIBE_MAX_LOOKBACK_DAYS = 120;

/**
 * A one-off catch-up can look further back with the cron's `?days=N` (§218): calls the old
 * domain-only matching skipped are past the two-day window, so the schedule alone never reaches
 * them. Still a few a run, oldest first, so a backlog drains over several runs.
 */
export function scribeLookbackDays(param: string | null): number {
  const n = Number(param);
  return param !== null && Number.isInteger(n) && n >= 1 ? Math.min(n, SCRIBE_MAX_LOOKBACK_DAYS) : SCRIBE_LOOKBACK_DAYS;
}

/**
 * Should the pass (re)ingest a call it already has a record for? A SUMMARISED one, never. Any
 * other record is retried only inside the normal two-day window, where Gemini's notes can still
 * be landing; past it, the record is final (a failed summary has its own retry pass).
 *
 * ⚠️ Without this a catch-up never drained: a call with no Gemini notes is stored NO_TRANSCRIPT
 * and was fetched again on every run, so, oldest first, the first six such calls filled every
 * run's batch and the backlog behind them never moved.
 */
export function scribeShouldIngest(status: string | undefined, callEnd: string | null | undefined, now: number): boolean {
  if (status === undefined) return true;
  if (status === "SUMMARISED") return false;
  const end = callEnd ? new Date(callEnd).getTime() : NaN;
  return Number.isFinite(end) && now - end < SCRIBE_LOOKBACK_DAYS * 86_400_000;
}
