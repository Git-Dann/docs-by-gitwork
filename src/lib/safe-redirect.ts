/**
 * Where a sign-in may send someone afterwards (§430). Pure and edge-safe: used by the login
 * page, its server actions and the NextAuth `redirect` callback.
 *
 * A `callbackUrl` arrives from the query string, so it is attacker-controlled. Only a path on
 * this site is honoured. `//evil.com` and `/\evil.com` look like paths but browsers read them as
 * another host, and a tab or newline is stripped by the browser before it reads the URL, so
 * `/\t/evil.com` becomes `//evil.com`: all of those are refused.
 *
 * An absolute http(s) URL (the OAuth consent and desktop sign-in flows send our own full URL)
 * keeps only its path, query and hash, so it can never leave the site whatever host it named.
 */
export function safeRedirectPath(value: unknown, fallback = "/app"): string {
  if (typeof value !== "string" || !value) return fallback;
  let candidate = value;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const url = new URL(candidate);
      candidate = `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return fallback;
    }
  }
  return isSafePath(candidate) ? candidate : fallback;
}

function isSafePath(path: string): boolean {
  if (!path.startsWith("/")) return false;
  if (path.startsWith("//")) return false;
  if (path.includes("\\")) return false;
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return true;
}

/**
 * The NextAuth `redirect` callback's rule: a relative path stays on `baseUrl`; an absolute URL is
 * honoured only when its origin is exactly `baseUrl`'s (a prefix check let
 * `https://foundry.gitwork.co.uk.evil.com` and `https://foundry.gitwork.co.uk@evil.com` through).
 * Anything else lands on the dashboard.
 */
export function sameOriginRedirect(url: string, baseUrl: string): string {
  if (url.startsWith("/")) {
    return isSafePath(url) ? `${baseUrl}${url}` : `${baseUrl}/app`;
  }
  try {
    if (new URL(url).origin === new URL(baseUrl).origin) return url;
  } catch {
    // Unparseable: fall through to the dashboard.
  }
  return `${baseUrl}/app`;
}
