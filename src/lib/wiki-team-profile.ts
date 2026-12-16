/**
 * What a client's wiki Team page shows about each person (§356): the top of their public
 * profile (§139), without the links, the share panel or anything below About.
 *
 * ⚠️ The public profile is off until the PERSON switches it on, and the wiki is read by the
 * client. So the profile's own words (headline, location, one-liner, About, card colour) are used
 * only while that person's page is live. Without it the card shows only their name, photo and
 * job title. Nothing else from the Staff record (rates, clients, email, HR, personal details) is
 * read here.
 */
import { readCard, type CardColour, type CardPattern } from "@/lib/profile-card";

export interface WikiTeamProfile {
  /** Their profile headline, else their job title. */
  role: string | null;
  location: string | null;
  /** The one-liner under their name on their profile. */
  tagline: string | null;
  /** Their profile's About. */
  about: string | null;
  /** Their business card's colour and pattern, worn by the banner; null draws the house band. */
  banner: { colour: CardColour; pattern: CardPattern } | null;
}

export interface WikiTeamProfileSource {
  jobTitle: string | null;
  location: string | null;
  bio: string | null;
  archivedAt: Date | null;
  profilePublic: boolean;
  profileHeadline: string | null;
  profileSummary: string | null;
  profileCard: unknown;
}

export const EMPTY_TEAM_PROFILE: WikiTeamProfile = { role: null, location: null, tagline: null, about: null, banner: null };

const clean = (v: string | null | undefined): string | null => v?.trim() || null;

export function wikiTeamProfileOf(c: WikiTeamProfileSource | null | undefined): WikiTeamProfile {
  if (!c) return EMPTY_TEAM_PROFILE;
  const live = c.profilePublic && !c.archivedAt;
  if (!live) return { ...EMPTY_TEAM_PROFILE, role: clean(c.jobTitle) };
  const card = c.profileCard ? readCard(c.profileCard) : null;
  return {
    role: clean(c.profileHeadline) ?? clean(c.jobTitle),
    location: clean(c.location),
    tagline: clean(c.bio),
    about: clean(c.profileSummary),
    banner: card ? { colour: card.colour, pattern: card.pattern } : null,
  };
}

/**
 * One person can have two Staff records (§121). Prefer the one whose profile is live, then any
 * unarchived one, so a stale duplicate never hides a profile they did switch on.
 */
export function pickProfileRecord<T extends WikiTeamProfileSource>(rows: readonly T[]): T | null {
  return rows.find((r) => r.profilePublic && !r.archivedAt) ?? rows.find((r) => !r.archivedAt) ?? null;
}

/**
 * Roughly how much of an About fits the wiki's profile pop-up, which is one fixed size and never
 * scrolls (§388). A guide for the profile form's counter: the pop-up itself measures what fits.
 */
export const WIKI_ABOUT_FITS = 500;

/** Where an About may be cut: after each word, so a cut never splits one. Ascending, unique. */
export function aboutCutPoints(text: string): number[] {
  const out: number[] = [];
  const re = /\S(?=\s|$)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) out.push(m.index + 1);
  return out;
}

/** The About up to `end`, ending "…" when anything was left off, without a dangling comma or dash. */
export function aboutUpTo(text: string, end: number): string {
  if (end >= text.trimEnd().length) return text.trimEnd();
  const head = text.slice(0, end).replace(/[\s,;:.\-–—(]+$/u, "");
  return head ? `${head}…` : "…";
}
