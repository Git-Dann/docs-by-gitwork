/**
 * `/wiki/<client>` for the team (§371).
 *
 * `/wiki/<x>` is the old one-segment share address: `<x>` is a share token, and a token still
 * wins. But people write `/wiki/campfire?section=pages` by hand, meaning the client's wiki, and
 * that was a 404 for everyone (a handover message in Slack, Dec 2026). When `<x>` is not a share
 * token, looks like a client slug and the viewer is signed in, they go to the wiki in Portal,
 * `?section=` becoming the `#section` Portal's wiki opens on. Portal's own gate then decides
 * whether they may see it, and says 404 for a client that doesn't exist.
 *
 * Signed out stays a plain 404: no client's name is confirmed to someone outside, and an
 * expired share link never turns into a sign-in page.
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SECTION = /^[a-z][a-z0-9-]{0,39}$/;

export function wikiForwardTarget(segment: string, section: string | null | undefined, signedIn: boolean): string | null {
  if (!signedIn) return null;
  const slug = segment.trim().toLowerCase();
  if (!SLUG.test(slug) || slug.length > 80) return null;
  const s = (section ?? "").trim().toLowerCase();
  return `/app/portal/${slug}/wiki${SECTION.test(s) ? `#${s}` : ""}`;
}
