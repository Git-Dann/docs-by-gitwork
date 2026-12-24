/**
 * What the common cookies are for, and where that is published. Every `purpose` here was read on
 * the page in `source` in December 2026. A cookie that is not on this list has no purpose in the
 * table: guessing one would end up in somebody's legal policy.
 */
import type { StoredItem } from "@/types/pulse-privacy";

export interface KnownCookie {
  name: RegExp;
  /** How a policy would write a name that ends in an id: "_ga_" of "_ga_1A2B3C". */
  stem?: string;
  owner: string;
  use: NonNullable<StoredItem["use"]>;
  purpose: string;
  source: string;
}

const GA = "https://support.google.com/analytics/answer/11397207";
const GOOGLE = "https://policies.google.com/technologies/cookies";
const GOOGLE_ADS = "https://business.safety.google/adscookies/";
const CLARITY = "https://learn.microsoft.com/en-us/clarity/setup-and-installation/cookie-list";
const LINKEDIN = "https://www.linkedin.com/legal/l/cookie-table";
const HUBSPOT = "https://knowledge.hubspot.com/privacy-and-consent/what-cookies-does-hubspot-set-in-a-visitor-s-browser";
const CLOUDFLARE = "https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/";
const INTERCOM = "https://www.intercom.com/help/en/articles/2361922-intercom-messenger-cookies";
const SHOPIFY = "https://www.shopify.com/legal/cookies";
const WOO = "https://woocommerce.com/document/woocommerce-cookies/";
const STRIPE = "https://stripe.com/cookie-settings";

export const KNOWN_COOKIES: readonly KnownCookie[] = [
  { name: /^_ga$/, owner: "Google Analytics", use: "analytics", purpose: "Tells one visitor from another", source: GA },
  { name: /^_ga_[A-Z0-9*]+$/i, stem: "_ga_", owner: "Google Analytics", use: "analytics", purpose: "Remembers the current visit", source: GA },
  { name: /^_gcl_au$/, owner: "Google Ads", use: "advertising", purpose: "Advertising, analytics and security for Google's ad products", source: GOOGLE_ADS },
  { name: /^IDE$/, owner: "Google Ads", use: "advertising", purpose: "Advertising and security for Google's ad products", source: GOOGLE_ADS },
  { name: /^__gads$/, owner: "Google Ads", use: "advertising", purpose: "Advertising and security for Google's ad products", source: GOOGLE_ADS },
  { name: /^test_cookie$/, owner: "Google Ads", use: "advertising", purpose: "Part of how Google's ad products work (Google lists it as functionality)", source: GOOGLE_ADS },
  { name: /^NID$/, owner: "Google", use: "functional", purpose: "Remembers preferences for Google services on the page", source: GOOGLE },
  { name: /^YSC$/, owner: "YouTube", use: "functional", purpose: "Makes sure requests in a visit come from the visitor, to stop spam and fraud", source: GOOGLE },
  { name: /^VISITOR_INFO1_LIVE$/, owner: "YouTube", use: "functional", purpose: "Remembers YouTube preferences and helps find problems with the service", source: GOOGLE },
  { name: /^_GRECAPTCHA$/, owner: "Google reCAPTCHA", use: "necessary", purpose: "Tells people from robots", source: "https://developers.google.com/recaptcha/docs/faq" },
  { name: /^_clck$/, owner: "Microsoft Clarity", use: "analytics", purpose: "Keeps a visitor ID and preferences for this site", source: CLARITY },
  { name: /^_clsk$/, owner: "Microsoft Clarity", use: "analytics", purpose: "Joins a visitor's page views into one session recording", source: CLARITY },
  { name: /^CLID$/, owner: "Microsoft Clarity", use: "analytics", purpose: "Records when Clarity first saw this visitor on any site", source: CLARITY },
  { name: /^MUID$/, owner: "Microsoft", use: "advertising", purpose: "Identifies web browsers that visit Microsoft sites", source: CLARITY },
  { name: /^_ttp$/, owner: "TikTok Pixel", use: "advertising", purpose: "Measures and improves TikTok advertising", source: "https://ads.tiktok.com/resources/help/article/using-cookies-with-tiktok-pixel" },
  { name: /^bcookie$/, owner: "LinkedIn", use: "functional", purpose: "Identifies the browser, to detect abuse", source: LINKEDIN },
  { name: /^lidc$/, owner: "LinkedIn", use: "functional", purpose: "Chooses which data centre answers", source: LINKEDIN },
  { name: /^li_gc$/, owner: "LinkedIn", use: "functional", purpose: "Stores a visitor's cookie choice for LinkedIn", source: LINKEDIN },
  { name: /^UserMatchHistory$/, owner: "LinkedIn", use: "advertising", purpose: "Matches IDs for LinkedIn Ads", source: LINKEDIN },
  { name: /^__hstc$/, owner: "HubSpot", use: "analytics", purpose: "Tracks a visitor's visits", source: HUBSPOT },
  { name: /^hubspotutk$/, owner: "HubSpot", use: "analytics", purpose: "Keeps track of who a visitor is", source: HUBSPOT },
  { name: /^__hssc$/, owner: "HubSpot", use: "analytics", purpose: "Keeps track of sessions", source: HUBSPOT },
  { name: /^__hs_opt_out$/, owner: "HubSpot", use: "necessary", purpose: "Remembers not to ask about cookies again", source: HUBSPOT },
  { name: /^__kla_id$/, owner: "Klaviyo", use: "advertising", purpose: "Tracks and identifies visitors for email marketing", source: "https://help.klaviyo.com/hc/en-us/articles/360034666712" },
  { name: /^ph_.+_posthog$/, stem: "ph_", owner: "PostHog", use: "analytics", purpose: "Remembers the visitor for product analytics", source: "https://posthog.com/docs/libraries/js/persistence" },
  { name: /^intercom-id-/, stem: "intercom-id", owner: "Intercom", use: "functional", purpose: "Identifies a visitor to the chat before they give a name", source: INTERCOM },
  { name: /^intercom-session-/, stem: "intercom-session", owner: "Intercom", use: "functional", purpose: "Keeps track of a chat session and earlier conversations", source: INTERCOM },
  { name: /^intercom-device-id-/, stem: "intercom-device-id", owner: "Intercom", use: "functional", purpose: "Identifies each device that uses the chat", source: INTERCOM },
  { name: /^__cf_bm$/, owner: "Cloudflare", use: "necessary", purpose: "Tells people from robots", source: CLOUDFLARE },
  { name: /^cf_clearance$/, owner: "Cloudflare", use: "necessary", purpose: "Remembers that a visitor passed a robot check", source: CLOUDFLARE },
  { name: /^_cfuvid$/, owner: "Cloudflare", use: "necessary", purpose: "Applies limits on how often one visitor can ask", source: CLOUDFLARE },
  { name: /^__stripe_mid$/, owner: "Stripe", use: "necessary", purpose: "Prevents payment fraud", source: STRIPE },
  { name: /^__stripe_sid$/, owner: "Stripe", use: "necessary", purpose: "Prevents payment fraud", source: STRIPE },
  { name: /^OptanonConsent$/, owner: "OneTrust", use: "necessary", purpose: "Remembers the visitor's cookie choice", source: "https://my.onetrust.com/articles/en_US/Knowledge/UUID-2dc719a8-4be5-8d16-1dc8-c7b4147b88e0" },
  { name: /^_shopify_essential$/, owner: "Shopify", use: "necessary", purpose: "Keeps the shop working: session, checkout and tamper protection", source: SHOPIFY },
  { name: /^_shopify_analytics$/, owner: "Shopify", use: "analytics", purpose: "Shop analytics", source: SHOPIFY },
  { name: /^_shopify_s$/, owner: "Shopify", use: "analytics", purpose: "Shop analytics", source: SHOPIFY },
  { name: /^localization$/, owner: "Shopify", use: "necessary", purpose: "Sets the basket to the visitor's country", source: SHOPIFY },
  { name: /^woocommerce_(?:cart_hash|items_in_cart)$/, owner: "WooCommerce", use: "necessary", purpose: "Notices when the basket changes", source: WOO },
  { name: /^wp_woocommerce_session_/, stem: "wp_woocommerce_session_", owner: "WooCommerce", use: "necessary", purpose: "Finds the visitor's basket", source: WOO },
  { name: /^wordpress_test_cookie$/, owner: "WordPress", use: "necessary", purpose: "Checks that the browser accepts cookies", source: "https://developer.wordpress.org/advanced-administration/wordpress/cookies/" },
  { name: /^AWSALB(?:CORS)?$/, owner: "Amazon Web Services", use: "necessary", purpose: "Keeps a visitor on the same server", source: "https://docs.aws.amazon.com/elasticloadbalancing/latest/application/sticky-sessions.html" },
  { name: /^PHPSESSID$/, owner: "PHP", use: "necessary", purpose: "Keeps the visitor's session on the server", source: "https://www.php.net/manual/en/session.configuration.php" },
  { name: /^csrftoken$/, owner: "Django", use: "necessary", purpose: "Stops other sites sending forms as the visitor", source: "https://docs.djangoproject.com/en/5.1/ref/settings/#csrf-cookie-name" },
  { name: /^XSRF-TOKEN$/, owner: "Laravel or similar", use: "necessary", purpose: "Stops other sites sending forms as the visitor", source: "https://laravel.com/docs/12.x/csrf" },
];

export const knownCookie = (name: string): KnownCookie | null => KNOWN_COOKIES.find((k) => k.name.test(name)) ?? null;
