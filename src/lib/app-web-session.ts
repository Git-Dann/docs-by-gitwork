/**
 * The web session the iOS app opens a wiki page with (CLAUDE.md §442). Pure and edge-safe: the
 * middleware's Auth.js config reads it too. The code that starts one is
 * src/server/auth/web-session-code.ts.
 */

/** The Auth.js provider a code is redeemed through. */
export const APP_WEB_SESSION_PROVIDER = "app-web-session";

/**
 * How long such a session lasts, however much it is used. Auth.js renews a session every time it
 * is read, so without a fixed end the app's visit to one page would become a rolling 30-day
 * sign-in. The app gets a new one each time it opens a page.
 */
export const APP_WEB_SESSION_MS = 8 * 60 * 60 * 1000;

/** True once an app-opened session has reached its end. False for every other session. */
export function appSessionEnded(token: Record<string, unknown> | null | undefined, now = Date.now()): boolean {
  const endsAt = token?.appSessionEndsAt;
  return typeof endsAt === "number" && now >= endsAt;
}

/**
 * The page a code may open: a client's wiki, `/wiki/<client>?section=…`, and nothing else. The
 * path is resolved first, so `/wiki/../app/settings` is judged by where it really goes. Null when
 * it isn't one.
 */
export function wikiPathForAppSession(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1024 || !value.startsWith("/wiki/")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  const base = "https://foundry.invalid";
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.origin !== base || !/^\/wiki\/[A-Za-z0-9][A-Za-z0-9_-]*$/.test(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}
