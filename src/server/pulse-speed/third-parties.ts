/**
 * Who a request belongs to. Matched on the end of the hostname, longest first; an unknown
 * host is shown by its own domain, never guessed at.
 *
 * `hosting` marks a service that delivers the site's own files (its shop platform, its image
 * CDN). It is a third party by address only: telling a Shopify shop to remove Shopify is noise.
 */
import { registrableDomain } from "@/server/pulse-lite/registrable-domain";
import { isFirstPartyHost } from "@/server/pulse-checks/web-basics";

export interface Company {
  name: string;
  purpose: string | null;
  hosting: boolean;
}

const row = (name: string, purpose: string, domains: string, hosting = false) =>
  domains.split(" ").map((d) => [d, { name, purpose, hosting }] as const);

const COMPANIES: ReadonlyMap<string, Company> = new Map([
  ...row("Google Tag Manager", "Tag manager", "googletagmanager.com"),
  ...row("Google Analytics", "Analytics", "google-analytics.com analytics.google.com"),
  ...row("Google Ads", "Advertising", "doubleclick.net googlesyndication.com googleadservices.com adservice.google.com googletagservices.com 2mdn.net adtrafficquality.google"),
  ...row("Google Fonts", "Fonts", "fonts.googleapis.com fonts.gstatic.com"),
  ...row("Google Maps", "Maps", "maps.googleapis.com maps.gstatic.com maps.google.com"),
  ...row("Google reCAPTCHA", "Bot protection", "recaptcha.net"),
  ...row("Google sign-in", "Sign-in", "accounts.google.com"),
  ...row("Google", "Google services", "google.com google.co.uk gstatic.com googleapis.com googleusercontent.com"),
  ...row("YouTube", "Video", "youtube.com youtube-nocookie.com ytimg.com ggpht.com googlevideo.com"),
  ...row("Meta (Facebook)", "Advertising", "facebook.net facebook.com fbcdn.net instagram.com cdninstagram.com"),
  ...row("TikTok", "Advertising", "tiktok.com ttwstatic.com tiktokcdn.com"),
  ...row("LinkedIn", "Advertising", "licdn.com linkedin.com"),
  ...row("X (Twitter)", "Social", "twitter.com twimg.com ads-twitter.com x.com t.co"),
  ...row("Pinterest", "Advertising", "pinimg.com pinterest.com"),
  ...row("Snapchat", "Advertising", "sc-static.net snapchat.com"),
  ...row("Reddit", "Advertising", "redditstatic.com reddit.com"),
  ...row("Microsoft Ads", "Advertising", "bing.com"),
  ...row("Microsoft Clarity", "Session recording", "clarity.ms"),
  ...row("Criteo", "Advertising", "criteo.com criteo.net"),
  ...row("Amazon Ads", "Advertising", "amazon-adsystem.com"),
  ...row("Taboola", "Advertising", "taboola.com"),
  ...row("Outbrain", "Advertising", "outbrain.com"),
  ...row("AppNexus", "Advertising", "adnxs.com"),
  ...row("Rubicon", "Advertising", "rubiconproject.com"),
  ...row("The Trade Desk", "Advertising", "adsrvr.org"),
  ...row("AdRoll", "Advertising", "adroll.com"),
  ...row("LiveRamp", "Advertising", "rlcdn.com"),
  ...row("LiveIntent", "Advertising", "liadm.com"),
  ...row("Wunderkind", "Advertising", "bounceexchange.com bouncex.net"),
  ...row("Lotame", "Advertising", "crwdcntrl.net"),
  ...row("Epsilon", "Advertising", "dotomi.com"),
  ...row("Tapad", "Advertising", "tapad.com"),
  ...row("ID5", "Advertising", "id5-sync.com"),
  ...row("Oracle BlueKai", "Advertising", "bluekai.com"),
  ...row("Bombora", "Advertising", "ml314.com"),
  ...row("6sense", "Advertising", "6sc.co 6sense.com"),
  ...row("Awin", "Advertising", "awin1.com dwin1.com"),
  ...row("Yandex Metrica", "Session recording", "yandex.ru"),
  ...row("Smartlook", "Session recording", "smartlook.com smartlook.cloud"),
  ...row("Inspectlet", "Session recording", "inspectlet.com"),
  ...row("Lucky Orange", "Session recording", "luckyorange.com luckyorange.net"),
  ...row("Crazy Egg", "Session recording", "crazyegg.com"),
  ...row("Quantum Metric", "Session recording", "quantummetric.com"),
  ...row("Glassbox", "Session recording", "glassboxdigital.io glassboxcdn.com"),
  ...row("SessionCam", "Session recording", "sessioncam.com"),
  ...row("Tealium", "Tag manager", "tealiumiq.com tiqcdn.com"),
  ...row("Bizible", "Marketing", "bizible.com"),
  ...row("ZoomInfo", "Marketing", "zoominfo.com"),
  ...row("Oktopost", "Marketing", "okt.to oktopost.com"),
  ...row("Clearbit", "Marketing", "clearbit.com clearbitjs.com"),
  ...row("Listrak", "Marketing", "listrak.com listrakbi.com"),
  ...row("Ometria", "Marketing", "ometria.com"),
  ...row("Dotdigital", "Marketing", "dotdigital.com trackedweb.net"),
  ...row("Hotjar", "Session recording", "hotjar.com hotjar.io"),
  ...row("FullStory", "Session recording", "fullstory.com"),
  ...row("Contentsquare", "Session recording", "contentsquare.net"),
  ...row("Mouseflow", "Session recording", "mouseflow.com"),
  ...row("LogRocket", "Session recording", "logrocket.com logrocket.io lr-ingest.io lr-in.com"),
  ...row("Segment", "Analytics", "segment.com segment.io"),
  ...row("Mixpanel", "Analytics", "mixpanel.com mxpnl.com"),
  ...row("Amplitude", "Analytics", "amplitude.com"),
  ...row("PostHog", "Analytics", "posthog.com"),
  ...row("Heap", "Analytics", "heapanalytics.com heap-api.com"),
  ...row("Plausible", "Analytics", "plausible.io"),
  ...row("Fathom", "Analytics", "usefathom.com"),
  ...row("Cloudflare Web Analytics", "Analytics", "cloudflareinsights.com"),
  ...row("Cloudflare", "Bot protection", "challenges.cloudflare.com"),
  ...row("Adobe", "Analytics", "adobedtm.com omtrdc.net demdex.net 2o7.net everesttech.net"),
  ...row("Adobe Fonts", "Fonts", "typekit.net typekit.com"),
  ...row("Font Awesome", "Fonts", "fontawesome.com"),
  ...row("Monotype", "Fonts", "fonts.net myfonts.net"),
  ...row("Snowplow", "Analytics", "snowplowanalytics.com"),
  ...row("Chartbeat", "Analytics", "chartbeat.com chartbeat.net"),
  ...row("comScore", "Analytics", "scorecardresearch.com"),
  ...row("Parse.ly", "Analytics", "parsely.com"),
  ...row("Quantcast", "Analytics", "quantserve.com quantcast.com quantcount.com quantcast.mgr.consensu.org"),
  ...row("Optimizely", "A/B testing", "optimizely.com"),
  ...row("VWO", "A/B testing", "visualwebsiteoptimizer.com"),
  ...row("Dynamic Yield", "Personalisation", "dynamicyield.com"),
  ...row("OneTrust", "Cookie banner", "cookielaw.org onetrust.com cookiepro.com"),
  ...row("Cookiebot", "Cookie banner", "cookiebot.com cookiebot.eu"),
  ...row("CookieYes", "Cookie banner", "cookieyes.com cdn-cookieyes.com"),
  ...row("Usercentrics", "Cookie banner", "usercentrics.eu usercentrics.com"),
  ...row("Didomi", "Cookie banner", "didomi.io privacy-center.org"),
  ...row("TrustArc", "Cookie banner", "trustarc.com truste.com"),
  ...row("Osano", "Cookie banner", "osano.com"),
  ...row("Sourcepoint", "Cookie banner", "sp-prod.net privacy-mgmt.com"),
  ...row("Intercom", "Chat", "intercom.io intercomcdn.com intercom.com"),
  ...row("Drift", "Chat", "drift.com driftt.com"),
  ...row("Zendesk", "Chat", "zendesk.com zdassets.com zopim.com"),
  ...row("Crisp", "Chat", "crisp.chat"),
  ...row("Tawk.to", "Chat", "tawk.to"),
  ...row("LiveChat", "Chat", "livechatinc.com"),
  ...row("Gorgias", "Chat", "gorgias.chat gorgias.io"),
  ...row("HubSpot", "Marketing", "hs-scripts.com hubspot.com hs-analytics.net hsforms.net hsforms.com hs-banner.com hscollectedforms.net hsadspixel.net hubapi.com usemessages.com hubspotusercontent-na1.net"),
  ...row("Klaviyo", "Marketing", "klaviyo.com"),
  ...row("Mailchimp", "Marketing", "mailchimp.com list-manage.com chimpstatic.com"),
  ...row("Marketo", "Marketing", "marketo.net marketo.com mktoresp.com"),
  ...row("Salesforce", "Marketing", "salesforce.com pardot.com force.com exacttarget.com"),
  ...row("Attentive", "Marketing", "attn.tv attentivemobile.com"),
  ...row("Yotpo", "Reviews", "yotpo.com"),
  ...row("Trustpilot", "Reviews", "trustpilot.com"),
  ...row("Okendo", "Reviews", "okendo.io"),
  ...row("Bazaarvoice", "Reviews", "bazaarvoice.com"),
  ...row("Sentry", "Error tracking", "sentry.io sentry-cdn.com"),
  ...row("Datadog", "Error tracking", "datadoghq.com datadoghq-browser-agent.com datadoghq.eu"),
  ...row("New Relic", "Error tracking", "newrelic.com nr-data.net"),
  ...row("Bugsnag", "Error tracking", "bugsnag.com"),
  ...row("Rollbar", "Error tracking", "rollbar.com"),
  ...row("Akamai mPulse", "Error tracking", "go-mpulse.net"),
  ...row("Stripe", "Payments", "stripe.com stripe.network"),
  ...row("PayPal", "Payments", "paypal.com paypalobjects.com"),
  ...row("Klarna", "Payments", "klarna.com klarnaservices.com klarnacdn.net"),
  ...row("Clearpay / Afterpay", "Payments", "afterpay.com clearpay.co.uk"),
  ...row("Vimeo", "Video", "vimeo.com vimeocdn.com"),
  ...row("Wistia", "Video", "wistia.com wistia.net"),
  ...row("Mux", "Video", "mux.com"),
  ...row("Spotify", "Embeds", "spotify.com scdn.co"),
  ...row("Typeform", "Forms", "typeform.com"),
  ...row("Calendly", "Booking", "calendly.com"),
  ...row("Mapbox", "Maps", "mapbox.com"),
  ...row("jsDelivr", "Public code library host", "jsdelivr.net"),
  ...row("unpkg", "Public code library host", "unpkg.com"),
  ...row("cdnjs", "Public code library host", "cdnjs.cloudflare.com"),
  ...row("jQuery CDN", "Public code library host", "jquery.com"),
  ...row("hCaptcha", "Bot protection", "hcaptcha.com"),
  ...row("Shopify", "Shop platform", "shopify.com shopifycdn.com shopifycdn.net shopifysvc.com shop.app shopifycloud.com", true),
  ...row("Webflow", "Site host", "website-files.com webflow.com", true),
  ...row("Wix", "Site host", "wixstatic.com parastorage.com wix.com", true),
  ...row("Squarespace", "Site host", "squarespace.com squarespace-cdn.com sqspcdn.com", true),
  ...row("WordPress.com", "Site host", "wp.com wordpress.com", true),
  ...row("Framer", "Site host", "framerusercontent.com framer.com", true),
  ...row("Vercel", "Site host", "vercel.app vercel-storage.com vercel-scripts.com vercel-insights.com", true),
  ...row("Netlify", "Site host", "netlify.app netlify.com", true),
  ...row("Cloudinary", "Image host", "cloudinary.com", true),
  ...row("imgix", "Image host", "imgix.net", true),
  ...row("Contentful", "Content host", "ctfassets.net", true),
  ...row("Sanity", "Content host", "sanity.io", true),
  ...row("Prismic", "Content host", "prismic.io", true),
  ...row("Storyblok", "Content host", "storyblok.com", true),
  ...row("DatoCMS", "Content host", "datocms-assets.com", true),
  ...row("Amazon CloudFront", "File host", "cloudfront.net", true),
  ...row("Amazon S3", "File host", "amazonaws.com", true),
  ...row("Azure", "File host", "azureedge.net windows.net azurefd.net", true),
  ...row("Google Cloud Storage", "File host", "storage.googleapis.com", true),
  ...row("Fastly", "File host", "fastly.net fastlylb.net", true),
  ...row("Akamai", "File host", "akamaized.net akamaihd.net edgesuite.net", true),
  ...row("Supabase", "Backend", "supabase.co", true),
  ...row("Firebase", "Backend", "firebaseio.com firebaseapp.com web.app", true),
]);

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The brand part of a domain: "allbirds" of allbirds.co.uk. */
function brandOf(host: string): string {
  return (registrableDomain(host) ?? host).split(".")[0] ?? "";
}

/**
 * The company behind a URL, or null when it is the site's own. A domain that carries the
 * site's own name (githubassets.com for github.com) is the site's too.
 */
export function companyFor(url: string, pageUrl: string): Company | null {
  const host = hostOf(url);
  const page = hostOf(pageUrl);
  if (!host || !page || isFirstPartyHost(host, page)) return null;
  const labels = host.split(".");
  for (let i = 0; i < labels.length - 1; i += 1) {
    const known = COMPANIES.get(labels.slice(i).join("."));
    // youtube.com loading ytimg.com is YouTube loading its own files.
    if (known) return brandOf(page).length >= 4 && known.name.toLowerCase().startsWith(brandOf(page)) ? null : known;
  }
  const brand = brandOf(page);
  if (brand.length >= 5 && brandOf(host).includes(brand)) return null;
  return { name: registrableDomain(host) ?? host, purpose: null, hosting: false };
}
