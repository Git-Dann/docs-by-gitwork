/**
 * `/wiki/<client>`: one link for the team and the client (§385, §399).
 *
 * `/wiki/<x>` is the old one-segment share address: `<x>` is a share token, and a token still
 * wins. When it isn't one, `<x>` is read as a client's slug, and the link opens the wiki for
 * whoever is looking:
 *
 *   - a Gitwork login (a NextAuth session) goes to the wiki in Portal, `?section=` becoming the
 *     `#section` Portal's wiki opens on; Portal's own gate then decides what they may see;
 *   - a client user signed in to that client's wiki goes to their copy of it (src/app/wiki/[slug]);
 *   - anyone else is asked to sign in, and comes back to the same link (§399).
 *
 * The deep part of the link (`section`, `page`, `at`) survives every hop: a page in Pages and a
 * heading on it, so "Copy link" on a Page opens on that page and that heading for everyone.
 * Every value is checked against a narrow pattern before it goes into an address.
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SECTION = /^[a-z][a-z0-9-]{0,39}$/;
/** A page id (a cuid today; anything id-like is let through, nothing else). */
const PAGE = /^[A-Za-z0-9_-]{1,64}$/;
/** A heading's anchor on a page (`headingAnchor`). */
const AT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface WikiDeepLink {
  section?: string | null;
  page?: string | null;
  at?: string | null;
}

/** The deep part of a wiki link, cleaned: anything that isn't the right shape is dropped. */
export function cleanDeepLink(input: WikiDeepLink): { section: string | null; page: string | null; at: string | null } {
  const section = (input.section ?? "").trim().toLowerCase();
  const page = (input.page ?? "").trim();
  const at = (input.at ?? "").trim().toLowerCase();
  const okSection = SECTION.test(section) ? section : null;
  const okPage = PAGE.test(page) ? page : null;
  return {
    section: okSection,
    page: okPage,
    // A heading only means something on a page.
    at: okPage && AT.test(at) && at.length <= 80 ? at : null,
  };
}

/** `?section=…&page=…&at=…` for a share link, or "" when there's nothing to carry. */
export function deepLinkQuery(input: WikiDeepLink): string {
  const { section, page, at } = cleanDeepLink(input);
  const q = new URLSearchParams();
  if (section) q.set("section", section);
  if (page) q.set("page", page);
  if (at) q.set("at", at);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** The slug a one-segment `/wiki/<x>` names, or null when `<x>` can't be one. */
export function wikiSlugOf(segment: string): string | null {
  const slug = segment.trim().toLowerCase();
  return SLUG.test(slug) && slug.length <= 80 ? slug : null;
}

/** Where a signed-in Gitwork login goes: the wiki in Portal, on the section, page and heading. */
export function wikiForwardTarget(
  segment: string,
  section: string | null | undefined,
  signedIn: boolean,
  deep: { page?: string | null; at?: string | null } = {},
): string | null {
  if (!signedIn) return null;
  const slug = wikiSlugOf(segment);
  if (!slug) return null;
  const clean = cleanDeepLink({ section, ...deep });
  const q = new URLSearchParams();
  if (clean.page) q.set("page", clean.page);
  if (clean.at) q.set("at", clean.at);
  const query = q.toString();
  return `/app/portal/${slug}/wiki${query ? `?${query}` : ""}${clean.section ? `#${clean.section}` : ""}`;
}

/** Where a signed-in client user goes: their own copy of the wiki, on the same place. */
export function wikiShareTarget(slug: string, token: string, deep: WikiDeepLink): string {
  return `/wiki/${slug}/${encodeURIComponent(token)}${deepLinkQuery(deep)}`;
}

/** Where someone signed out goes: the sign-in, coming back to this same link. */
export function wikiSignInTarget(slug: string, deep: WikiDeepLink): string {
  return `/portal/login?next=${encodeURIComponent(`/wiki/${slug}${deepLinkQuery(deep)}`)}`;
}

/**
 * The link "Copy link" on a Page gives (§399): `/wiki/<client>?section=pages&page=…&at=…`.
 * No share token in it, so it is safe to paste anywhere: it opens only for someone who can
 * already sign in to that wiki, Gitwork or client.
 */
export function wikiPageLink(origin: string, slug: string, pageId: string, at?: string | null): string {
  return `${origin}/wiki/${slug}${deepLinkQuery({ section: "pages", page: pageId, at })}`;
}

/** The link "Copy link" on any wiki page gives (§399): `/wiki/<client>?section=…`. */
export function wikiSectionLink(origin: string, slug: string, section: string): string {
  return `${origin}/wiki/${slug}${section === "dashboard" ? "" : deepLinkQuery({ section })}`;
}

/** The slug in a `?next=` the portal sign-in was given: `/wiki/<slug>/<token>` or `/wiki/<slug>?…`. */
export function nextWikiSlug(path: string): string | null {
  const m = /^\/wiki\/([^/?#]+)(?:[/?#]|$)/.exec(path);
  return m ? m[1].toLowerCase() : null;
}

/** A #hash worth carrying through the team's sign-in (§399): a wiki section's name, nothing else. */
export function carriedHash(hash: string): string {
  return /^#[a-z][a-z0-9-]{0,39}$/.test(hash) ? hash : "";
}
