/**
 * Where a journey may go. One origin family per journey: the site's own registrable domain,
 * plus the places it hands a person to for signing in or for a hosted checkout. Anything else
 * is somebody else's site, so the journey stops there rather than clicking around on it.
 * Pure. The SSRF guard (url-guard.ts) still runs on every request; this only narrows it.
 */
import { registrableDomain } from "@/server/pulse-lite/registrable-domain";

/** Sign-in services a site sends people to and gets them back from. */
const SIGN_IN_HOSTS =
  /(^|\.)(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|auth0\.com|okta\.com|oktapreview\.com|onelogin\.com|b2clogin\.com|ciamlogin\.com|clerk\.accounts\.dev|accounts\.dev|kinde\.com|workos\.com|authkit\.app|stytch\.com|amazoncognito\.com|firebaseapp\.com|supabase\.co|descope\.com|frontegg\.com|fusionauth\.io)$/i;
/** Hosted checkouts. Reaching one is the point of a basket journey; paying needs the "submits" tick. */
const CHECKOUT_HOSTS = /^(checkout\.stripe\.com|buy\.stripe\.com|checkout\.shopify\.com|shop\.app|pay\.gocardless\.com|checkout\.paddle\.com|buy\.paddle\.com|[a-z0-9-]+\.lemonsqueezy\.com)$/i;
const RETURN_PARAMS = /^(redirect_uri|redirect_url|redirect|redirectto|redirect_to|return_to|returnto|return|returnurl|return_url|continue|callback|callbackurl|callback_url|next|service|relaystate)$/i;
const SIGN_IN_PATH = /oauth|authorize|openid|saml|\bsso\b|signin|sign-in|login|log-in/i;

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase().replace(/\.$/, "") : null;
  } catch {
    return null;
  }
}

export class OriginFamily {
  private readonly roots = new Set<string>();
  constructor(baseUrl: string) {
    this.add(baseUrl);
  }

  /** The site moved: its own first redirect landed on another domain (a rename, a shop host). */
  add(url: string): void {
    const host = hostOf(url);
    if (!host) return;
    // An unknown suffix gives no registrable domain. Then only this exact host counts, never a guess.
    this.roots.add(registrableDomain(host) ?? host.replace(/^www\./, ""));
  }

  isOwn(url: string): boolean {
    const host = hostOf(url);
    if (!host) return false;
    for (const root of this.roots) if (host === root || host.endsWith(`.${root}`)) return true;
    return false;
  }

  /** A sign-in page this site sends people to: a known service, or one asked to send them back here. */
  isSignIn(url: string): boolean {
    const host = hostOf(url);
    if (!host) return false;
    if (SIGN_IN_HOSTS.test(host)) return true;
    const u = new URL(url);
    if (!SIGN_IN_PATH.test(`${u.hostname}${u.pathname}`)) return false;
    if (u.searchParams.has("SAMLRequest")) return true;
    for (const [name, value] of u.searchParams) if (RETURN_PARAMS.test(name) && this.isOwn(value)) return true;
    return false;
  }

  /** May the page itself (not a picture or an advert in it) go here? */
  mayVisit(url: string): boolean {
    const host = hostOf(url);
    return host !== null && (this.isOwn(url) || this.isSignIn(url) || CHECKOUT_HOSTS.test(host));
  }

  /** May a saved secret be typed into a page or frame on this address? Never on a checkout. */
  mayTypeSecret(url: string): boolean {
    return this.isOwn(url) || this.isSignIn(url);
  }

  get name(): string {
    return [...this.roots][0] ?? "this site";
  }
}

/** Same site, by registrable domain. Used to decide whether saved secrets still belong. */
export function sameSite(a: string, b: string): boolean {
  return new OriginFamily(a).isOwn(b);
}

/** An address fit to store and show: no query, no fragment, no credentials. Tokens live in those. */
export function cleanUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return `${u.protocol}…`;
    return `${u.origin}${u.pathname}`.slice(0, 300);
  } catch {
    return raw.split(/[?#]/)[0].slice(0, 300);
  }
}
