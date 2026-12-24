// Whose server a script comes from: the site's own, a vendor everybody loads, a public library
// CDN, or somebody Pulse does not recognise. Used where the answer changes what may be said
// (a bundle Pulse did not read, a file no integrity hash protects).

/** Public library CDNs: the same file for every site that asks for it. */
export const PUBLIC_LIBRARY_CDN =
  /(?:^|\.)(?:cdnjs\.cloudflare\.com|jsdelivr\.net|unpkg\.com|esm\.sh|skypack\.dev|jspm\.io|code\.jquery\.com|ajax\.googleapis\.com|ajax\.aspnetcdn\.com|bootstrapcdn\.com)$/i;

/** Vendors whose tag changes under one address by design, so a hash would break it. */
const VENDOR_TAG_HOST = new RegExp(`(?:^|\\.)(?:${[
  // Google, Meta, Microsoft, other ad and analytics tags
  "googletagmanager\\.com", "google-analytics\\.com", "googleadservices\\.com", "googlesyndication\\.com", "doubleclick\\.net",
  "google\\.com", "gstatic\\.com", "googleapis\\.com", "youtube\\.com", "facebook\\.net", "facebook\\.com", "instagram\\.com",
  "clarity\\.ms", "bing\\.com", "msecnd\\.net", "licdn\\.com", "linkedin\\.com", "ads-twitter\\.com", "twitter\\.com", "x\\.com",
  "tiktok\\.com", "pinimg\\.com", "redditstatic\\.com", "snapchat\\.com", "sc-static\\.net", "quantserve\\.com", "scorecardresearch\\.com",
  "criteo\\.net", "criteo\\.com", "taboola\\.com", "outbrain\\.com", "adroll\\.com", "amazon-adsystem\\.com",
  // Product analytics, monitoring, experiments
  "segment\\.com", "segment\\.io", "mixpanel\\.com", "mxpnl\\.com", "amplitude\\.com", "heapanalytics\\.com", "hotjar\\.com", "hotjar\\.io",
  "fullstory\\.com", "posthog\\.com", "plausible\\.io", "usefathom\\.com", "simpleanalyticscdn\\.com", "cloudflareinsights\\.com", "matomo\\.cloud",
  "sentry-cdn\\.com", "sentry\\.io", "datadoghq-browser-agent\\.com", "newrelic\\.com", "nr-data\\.net", "bugsnag\\.com", "speedcurve\\.com", "go-mpulse\\.net",
  "optimizely\\.com", "adobedtm\\.com", "dynamicyield\\.com", "visualwebsiteoptimizer\\.com", "launchdarkly\\.com", "statsig\\.com", "contentsquare\\.net", "mouseflow\\.com", "crazyegg\\.com", "luckyorange\\.com",
  // Consent
  "cookielaw\\.org", "onetrust\\.com", "cookiebot\\.com", "cookiebot\\.eu", "usercentrics\\.eu", "iubenda\\.com", "termly\\.io", "osano\\.com", "trustarc\\.com", "didomi\\.io", "cookieyes\\.com",
  // Payments, sign-in, bot checks
  "stripe\\.com", "paypal\\.com", "paypalobjects\\.com", "braintreegateway\\.com", "adyen\\.com", "squarecdn\\.com", "klarna\\.com", "klarnacdn\\.net", "paddle\\.com", "chargebee\\.com", "lemonsqueezy\\.com",
  "hcaptcha\\.com", "recaptcha\\.net", "challenges\\.cloudflare\\.com", "auth0\\.com", "clerk\\.com", "clerk\\.accounts\\.dev", "okta\\.com", "oktacdn\\.com", "apple\\.com", "cdn-apple\\.com",
  // Chat, forms, support, marketing
  "intercom\\.io", "intercomcdn\\.com", "crisp\\.chat", "drift\\.com", "driftt\\.com", "zdassets\\.com", "zendesk\\.com", "tawk\\.to", "livechatinc\\.com", "freshchat\\.com", "olark\\.com", "helpscout\\.net", "tidio\\.co",
  "hs-scripts\\.com", "hs-analytics\\.net", "hs-banner\\.com", "hsforms\\.net", "hsforms\\.com", "hubspot\\.com", "hubspot\\.net", "hscollectedforms\\.net", "hsadspixel\\.net", "hsappstatic\\.net", "usemessages\\.com",
  "marketo\\.net", "marketo\\.com", "pardot\\.com", "salesforce\\.com", "force\\.com", "klaviyo\\.com", "mailchimp\\.com", "list-manage\\.com", "chimpstatic\\.com", "typeform\\.com", "calendly\\.com", "clearbit\\.com", "clearbitscripts\\.com", "6sc\\.co",
  // Media, reviews, fonts, site platforms
  "vimeo\\.com", "vimeocdn\\.com", "wistia\\.com", "wistia\\.net", "trustpilot\\.com", "yotpo\\.com", "typekit\\.net", "fonts\\.net", "fontawesome\\.com", "algolia\\.net", "mapbox\\.com", "disqus\\.com", "disquscdn\\.com", "addthis\\.com", "sharethis\\.com",
  "buttons\\.github\\.io", "shopify\\.com", "shop\\.app", "shopifycdn\\.com", "squarespace\\.com", "squarespace-cdn\\.com", "wixstatic\\.com", "parastorage\\.com", "website-files\\.com", "webflow\\.com", "wp\\.com", "framerusercontent\\.com", "vercel-scripts\\.com", "bigcommerce\\.com",
].join("|")})$`, "i");

export const isKnownVendorHost = (host: string): boolean => VENDOR_TAG_HOST.test(host) || PUBLIC_LIBRARY_CDN.test(host);

/** Storage and CDN hosts a build is commonly uploaded to. Whose build it is, the name does not say. */
export const RENTED_ASSET_HOST =
  /(?:^|\.)(?:cloudfront\.net|amazonaws\.com|azureedge\.net|azurefd\.net|blob\.core\.windows\.net|storage\.googleapis\.com|digitaloceanspaces\.com|r2\.dev|b-cdn\.net|fastly\.net|akamaized\.net|edgekey\.net|kxcdn\.com|netdna-ssl\.com|supabase\.co)$/i;

/** Last two labels, or three under a two-part public suffix such as co.uk. */
export function siteDomain(host: string): string {
  const labels = host.toLowerCase().split(".");
  const n = labels.length >= 3 && /^(?:co|com|org|net|gov|ac|edu)$/.test(labels[labels.length - 2]) && labels[labels.length - 1].length === 2 ? 3 : 2;
  return labels.slice(-n).join(".");
}

/** polyfill.io was sold in 2024 and then served malicious code to the sites loading it. */
export const isPolyfillIo = (host: string): boolean => /(?:^|\.)polyfill\.io$/i.test(host);
