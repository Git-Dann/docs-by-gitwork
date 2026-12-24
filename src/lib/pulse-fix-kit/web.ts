/** Fixes for what the live site sends: headers, cookies, caching, and the small files every site needs. */

import { parsePolicy, planCsp, policyProblems, serialise } from "./csp";
import { SUPPORTS } from "./render-config";
import { STACKS, builderName, publicDir } from "./stacks";
import { PLACEHOLDER, type FixDraft, type Generator, type KitContext } from "./types";

const page = (ctx: KitContext) => ctx.facts?.site?.url ?? ctx.origin ?? `https://${PLACEHOLDER}`;
const header = (ctx: KitContext, name: string) => ctx.facts?.site?.headers[name] ?? null;
const seesHeader = (ctx: KitContext, name: string) => `curl -sI ${page(ctx)} | grep -i ${name}`;

/** Said whenever a site builder, not the owner, decides the headers. */
function builderNote(ctx: KitContext): string[] {
  const b = ctx.stack === "builder" ? builderName(ctx.scan) : null;
  return b ? [`${b} sets the headers itself on most plans. Look for a custom headers setting, ask its support, or put a service you control in front of the site.`] : [];
}

const setHeader = (name: string, value: string, path = "/") => [{ kind: "headers" as const, path, set: [[name, value]] as [string, string][] }];

function hsts(ctx: KitContext): FixDraft | null {
  if (ctx.origin && !ctx.origin.startsWith("https://")) return null;
  return {
    title: "HSTS, starting with one day",
    why: "It tells browsers to use HTTPS for this site even when someone types or clicks an http link.",
    appliesTo: ctx.open(["hsts_header"]),
    parts: setHeader("Strict-Transport-Security", "max-age=86400"),
    steps: [
      "Release it with max-age=86400, which is one day.",
      "After a few days with no trouble, raise it to 604800 (a week), then to 31536000 (a year).",
      "Add includeSubDomains only once every subdomain works over HTTPS, including internal ones.",
      "Leave preload off unless you have read hstspreload.org. It is very slow to undo.",
    ],
    confidence: "ready",
    mustCheck: builderNote(ctx),
    verify: [seesHeader(ctx, "strict-transport-security")],
    caution: "While it is in force, the site cannot be opened over plain HTTP or with a broken certificate. That is why it starts at one day.",
  };
}

function nosniff(ctx: KitContext): FixDraft | null {
  return {
    title: "Stop browsers guessing file types",
    why: "Without it, a browser can treat an uploaded or mislabelled file as a script and run it.",
    appliesTo: ctx.open(["x_content_type_options"]),
    parts: setHeader("X-Content-Type-Options", "nosniff"),
    confidence: "ready",
    mustCheck: builderNote(ctx),
    verify: [seesHeader(ctx, "x-content-type-options")],
  };
}

function referrer(ctx: KitContext): FixDraft | null {
  return {
    title: "Referrer policy",
    why: "It fixes what other sites learn when someone follows a link from yours: your domain, never the full address.",
    appliesTo: ctx.open(["referrer_policy"]),
    parts: setHeader("Referrer-Policy", "strict-origin-when-cross-origin"),
    confidence: "ready",
    mustCheck: builderNote(ctx),
    verify: [seesHeader(ctx, "referrer-policy")],
  };
}

const FEATURES = ["camera", "microphone", "geolocation", "usb", "bluetooth", "serial", "midi", "display-capture"];

function permissions(ctx: KitContext): FixDraft | null {
  const used = ctx.facts?.site?.allowedFeatures ?? [];
  const off = FEATURES.filter((f) => !used.includes(f));
  const kept = FEATURES.filter((f) => used.includes(f));
  return {
    title: "Permissions policy",
    why: "It switches off device features that most sites never use, so a script that gets in cannot ask for them.",
    appliesTo: ctx.open(["permissions_policy"]),
    parts: setHeader("Permissions-Policy", off.map((f) => `${f}=()`).join(", ")),
    confidence: "check first",
    mustCheck: [
      `Take out any of these that a page of yours does use: ${off.join(", ")}. Pulse read the public pages, not the ones behind sign-in.`,
      ...(kept.length > 0 ? [`${kept.join(" and ")} ${kept.length === 1 ? "is" : "are"} left out because the page hands ${kept.length === 1 ? "it" : "them"} to something it embeds.`] : []),
      ...builderNote(ctx),
    ],
    verify: [seesHeader(ctx, "permissions-policy")],
    caution: "A feature on this list stops working on every page.",
  };
}

function opener(ctx: KitContext): FixDraft | null {
  return {
    title: "Keep other sites' windows apart",
    why: "A page that opens yours in a new window can otherwise keep hold of it.",
    appliesTo: ctx.open(["cross_origin_opener_policy"]),
    parts: setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups"),
    confidence: "ready",
    mustCheck: ["This value still lets sign-in and payment pop-ups that you open work. The stricter same-origin does not.", ...builderNote(ctx)],
    verify: [seesHeader(ctx, "cross-origin-opener-policy")],
  };
}

function framing(ctx: KitContext): FixDraft | null {
  const csp = header(ctx, "content-security-policy");
  const common = {
    title: "Stop other sites putting yours in a frame",
    why: "Someone can load your page invisibly inside theirs and trick a signed-in visitor into clicking your buttons.",
    appliesTo: ctx.open(["x_frame_options", "csp_frame_ancestors"]),
    confidence: "check first" as const,
    caution: "Any other site that embeds yours today will stop working.",
  };
  const mustCheck = ["If a partner or another site of yours shows this one in a frame, name it in frame-ancestors instead.", ...builderNote(ctx)];
  if (csp && !csp.includes(",") && policyProblems(csp).length === 0) {
    // Add to the policy they have. A second policy header would be enforced as well as the first.
    const rest = parsePolicy(csp).filter(([n]) => n !== "frame-ancestors");
    return {
      ...common,
      parts: setHeader("Content-Security-Policy", serialise([...rest, ["frame-ancestors", ["'self'"]]])),
      mustCheck: ["This is the policy you send now with frame-ancestors added. Change it where you set it today, so it is not sent twice.", ...(/'nonce-/.test(csp) ? ["Your policy has a nonce that changes on every request, so add the frame-ancestors part to your code rather than copying the whole line."] : []), ...mustCheck],
      verify: [seesHeader(ctx, "content-security-policy")],
    };
  }
  return { ...common, parts: setHeader("X-Frame-Options", "SAMEORIGIN"), mustCheck, verify: [seesHeader(ctx, "x-frame-options")] };
}

function csp(ctx: KitContext): FixDraft | null {
  const o = ctx.facts?.resourceOrigins;
  if (!o || header(ctx, "content-security-policy")) return null;
  const tech = [...(ctx.scan.techStack ?? []), ...(ctx.facts?.repo?.frameworks ?? [])];
  const plan = planCsp(o, { tech });
  if (policyProblems(plan.policy).length > 0) return null;
  const pages = o.pages.length;
  return {
    title: "Content-Security-Policy, reporting only",
    why: `It lists the places this site may load code and content from, so an injected script has nowhere to run from. It was built from what ${pages === 1 ? "the home page" : `${pages} pages`} loaded during the scan.`,
    appliesTo: ctx.open(["csp_header"]),
    parts: setHeader("Content-Security-Policy-Report-Only", plan.policy),
    steps: [
      "Release it as it is. Report-Only blocks nothing: browsers only note what the policy would have stopped.",
      "Use every part of the site with the browser's console open: sign in, pay, accept cookies, play a video. Each thing the policy would block shows there with its address.",
      "Add the addresses that belong, and release again until the console is quiet for a week or so.",
      "Rename the header to Content-Security-Policy. That is when it starts to protect people, and when Pulse's check passes.",
    ],
    confidence: "check first",
    mustCheck: [
      `Pulse saw ${pages === 1 ? "one page" : `${pages} pages`}, signed out and before any cookie choice. Anything that loads later is not in the list yet.`,
      ...(plan.vendors.length > 0 ? [`${plan.vendors.join(" and ")} ${plan.vendors.length === 1 ? "is" : "are"} allowed on all the hosts ${plan.vendors.length === 1 ? "it documents" : "they document"}, because they move between them.`] : []),
      ...(plan.inline === "unsafe-inline" ? [`The page has ${o.inlineScripts > 0 ? `${o.inlineScripts} inline ${o.inlineScripts === 1 ? "script" : "scripts"}` : "inline event handlers"}, so inline scripts are allowed with 'unsafe-inline'. That leaves a gap. ${ctx.stack === "next" ? "Next.js can put a nonce on them from middleware: see \"Content Security Policy\" in its docs." : "Moving them into files, or giving each a nonce, closes it."}`] : []),
      ...(plan.inline === "hashes" ? ["Inline scripts are allowed by a hash of their exact text. Change one and its hash has to change with it."] : []),
      ...(ctx.stack === "cloudflare" && plan.policy.length > 1900 ? ["Cloudflare cuts _headers lines at 2,000 characters and this one is close. Shorten it or set the header in a Function."] : []),
      ...builderNote(ctx),
    ],
    verify: [seesHeader(ctx, "content-security-policy")],
    caution: "Once you rename it, anything not on the list stops loading. Do not rename it on day one.",
  };
}

// ── Cookies ───────────────────────────────────────────────────────────────────

/** Set by a load balancer or firewall, which the app cannot change. */
const INFRASTRUCTURE = /^(?:AWSALB|AWSELB|__cf|cf_|_cfuvid|incap_|visid_|nlbi_|ak_|bm_|ARRAffinity|datadome)/i;
const SESSIONISH = /sess|sid$|auth|token|jwt|login|remember/i;

function cookies(ctx: KitContext): FixDraft | null {
  const keys = ctx.open(["secure_cookie_attributes", "session_cookie_httponly", "session_cookie_samesite"]);
  const weak = (ctx.facts?.site?.cookies ?? []).filter((c) => !c.secure || !c.sameSite || (keys.includes("session_cookie_httponly") && !c.httpOnly && SESSIONISH.test(c.name)));
  const own = weak.filter((c) => !INFRASTRUCTURE.test(c.name) && /^[\w.-]+$/.test(c.name));
  if (own.length === 0) return null;
  const others = weak.filter((c) => INFRASTRUCTURE.test(c.name));
  return {
    title: `Safer flags on ${own.length === 1 ? "a cookie" : `${own.length} cookies`}`,
    why: "Secure keeps a cookie off plain HTTP, SameSite keeps it out of requests other sites make, and HttpOnly keeps a session cookie away from scripts.",
    appliesTo: keys,
    parts: [{ kind: "cookies", cookies: own.slice(0, 12).map((c) => ({ name: c.name, httpOnly: c.httpOnly || SESSIONISH.test(c.name), sameSite: "Lax" as const })) }],
    confidence: "check first",
    mustCheck: [
      "SameSite=Lax suits a site people use directly. If another site shows yours in a frame and needs the cookie there, it has to be SameSite=None with Secure.",
      ...(own.some((c) => !c.httpOnly && SESSIONISH.test(c.name)) ? ["HttpOnly hides the cookie from your own scripts too. Make sure none of them reads it."] : []),
      ...(own.some((c) => !SESSIONISH.test(c.name)) ? [`Pulse left HttpOnly off ${own.filter((c) => !SESSIONISH.test(c.name) && !c.httpOnly).map((c) => c.name).slice(0, 5).join(", ") || "cookies"} where the name does not look like a session, because a script may need to read it.`] : []),
      ...(others.length > 0 ? [`${others.map((c) => c.name).join(", ")} comes from your host or firewall, so change it there if you can.`] : []),
    ],
    verify: [`curl -sI ${page(ctx)} | grep -i set-cookie`],
    caution: "A wrong SameSite or HttpOnly value can sign people out or break sign-in.",
  };
}

function djangoSettings(ctx: KitContext): FixDraft | null {
  const keys = ctx.open(["svc_django_ssl_redirect", "svc_django_hsts", "svc_django_secure_cookies", "svc_django_content_type_nosniff"]);
  const settings = [
    ...(keys.includes("svc_django_secure_cookies") ? ["SESSION_COOKIE_SECURE = True", "CSRF_COOKIE_SECURE = True"] : []),
    ...(keys.includes("svc_django_content_type_nosniff") ? ["SECURE_CONTENT_TYPE_NOSNIFF = True"] : []),
    ...(keys.includes("svc_django_hsts") ? ["SECURE_HSTS_SECONDS = 86400  # one day; raise to 604800, then 31536000"] : []),
    ...(keys.includes("svc_django_ssl_redirect") ? [
      "SECURE_SSL_REDIRECT = True",
      "# Needed when a proxy or load balancer handles HTTPS, and only if it always sets this header itself.",
      '# SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")',
    ] : []),
  ];
  const known = ctx.facts?.repo?.files.concat().map((f) => f.path).concat(ctx.facts.repo.otherFiles).find((p) => /(^|\/)settings\.py$/.test(p));
  return {
    title: "Django's production security settings",
    why: "Django ships these switched off so that local development works. Production needs them on.",
    appliesTo: keys,
    parts: [{ kind: "file", file: { path: known ?? "settings.py", language: "python", mode: "merge", note: "In the settings production uses, not the ones for local development.", content: `${settings.join("\n")}\n` } }],
    confidence: "check first",
    mustCheck: ["Production must already work over HTTPS.", ...(keys.includes("svc_django_ssl_redirect") ? ["If something in front of Django handles HTTPS, the redirect loops for ever until SECURE_PROXY_SSL_HEADER is set too."] : [])],
    verify: ["python manage.py check --deploy"],
    caution: "With these on, the site only works over HTTPS.",
  };
}

// ── Speed ─────────────────────────────────────────────────────────────────────

function assetCache(ctx: KitContext): FixDraft | null {
  const short = (ctx.facts?.site?.assets ?? []).filter((a) => !/immutable/i.test(a.cacheControl ?? "") && Number(/max-age=(\d+)/i.exec(a.cacheControl ?? "")?.[1] ?? 0) < 2_592_000);
  const folders = [...new Set(short.map((a) => a.path.slice(0, a.path.lastIndexOf("/") + 1)).filter((p) => p !== "/" && /^\/[\w\-./]+\/$/.test(p)))];
  // `/assets/js/` and `/assets/css/` are one rule for `/assets/`; the shortest that is not the root.
  const roots = folders.filter((p) => !folders.some((q) => q !== p && p.startsWith(q))).slice(0, 4);
  if (roots.length === 0) return null;
  const nextOwn = roots.every((r) => r.startsWith("/_next/static/"));
  const paths = nextOwn ? ["/_next/static/"] : roots;
  if (ctx.stack === "next" && nextOwn) return null;
  const example = short[0]!;
  return {
    title: "Cache files with a fingerprint for a year",
    why: `${example.path.split("/").pop()} has a hash in its name, so it never changes, yet browsers are told to ${example.cacheControl ? "ask for it again" : "work out for themselves how long to keep it"}. Returning visitors download it all again.`,
    appliesTo: ctx.open(["immutable_cache_assets"]),
    parts: paths.map((p) => ({ kind: "headers" as const, path: p, set: [["Cache-Control", "public, max-age=31536000, immutable"]] as [string, string][] })),
    confidence: "check first",
    mustCheck: [`Everything under ${paths.join(" and ")} must have a hash in its file name. A file there that keeps its name would be stuck in people's browsers for a year.`],
    verify: [`curl -sI ${new URL(example.path, page(ctx)).href} | grep -i cache-control`],
  };
}

function pageCache(ctx: KitContext): FixDraft | null {
  if (!SUPPORTS["html-cache"].includes(ctx.stack)) return null;
  return {
    title: "Say how pages may be cached",
    why: "The page is sent with no caching instruction, so each browser and proxy guesses, and some keep an old copy.",
    appliesTo: ctx.open(["caching_headers"]),
    parts: [{ kind: "html-cache", value: "no-cache" }],
    confidence: "ready",
    mustCheck: ["no-cache lets a browser keep the page but makes it check for a newer one each time, which is safe for any page. Pages that never change by visitor can be cached for longer."],
    verify: [seesHeader(ctx, "cache-control")],
  };
}

function compression(ctx: KitContext): FixDraft | null {
  return {
    title: `Compress what ${STACKS[ctx.stack]} sends`,
    why: "Text is being sent at full size. Compressed, it is usually a quarter of that, so pages open faster on a slow connection.",
    appliesTo: ctx.open(["compression"]),
    parts: [{ kind: "compression" }],
    confidence: ctx.stack === "django" ? "check first" : "ready",
    mustCheck: ctx.stack === "django" ? ["Compressing pages that hold a secret beside text the visitor controls can leak it (the BREACH attack). Django hides its own CSRF token from this; check any others, or compress in the web server instead."] : [],
    verify: [`curl -s -o /dev/null -D - -H 'Accept-Encoding: gzip' ${page(ctx)} | grep -i content-encoding`],
  };
}

function hideServer(ctx: KitContext): FixDraft | null {
  const says = header(ctx, "server");
  const powered = header(ctx, "x-powered-by");
  return {
    title: "Stop announcing the server version",
    why: `The site tells everyone what it runs on${says && /\d/.test(says) ? ` (${says})` : powered ? ` (${powered})` : ""}, which saves an attacker the trouble of finding out.`,
    appliesTo: ctx.open(["server_header_leakage", "no_server_version", "no_x_powered_by"]),
    parts: [{ kind: "hide-server" }],
    confidence: "ready",
    verify: [`curl -sI ${page(ctx)} | grep -iE 'server|x-powered-by'`],
  };
}

// ── Files at the root ─────────────────────────────────────────────────────────

function rootFile(ctx: KitContext, name: string, language: string, content: string) {
  const { dir, sure } = publicDir(ctx.stack, ctx.facts, ctx.scan.techStack ?? []);
  return {
    kind: "file" as const,
    file: { path: `${dir}${name}`, language, mode: "create" as const, content, note: sure ? undefined : `It has to open at ${ctx.origin}/${name}, so put it in the folder your site serves from its root.` },
  };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Pages worth listing: the site's own, without a query, once each, the home page first. */
export function listedPages(ctx: KitContext) {
  if (!ctx.origin) return [];
  const seen = new Set<string>();
  return (ctx.facts?.pages ?? []).filter((p) => {
    let u: URL;
    try { u = new URL(p.url); } catch { return false; }
    if (u.origin !== ctx.origin || u.search || /\/__pulse|\/(?:login|signin|sign-in|signup|cart|account|admin)(?:\/|$)/i.test(u.pathname)) return false;
    const id = u.pathname.replace(/\/$/, "") || "/";
    return !seen.has(id) && Boolean(seen.add(id));
  }).map((p) => ({ ...p, url: p.url.split("#")[0]! })).sort((a, b) => Number(new URL(b.url).pathname === "/") - Number(new URL(a.url).pathname === "/") || a.url.localeCompare(b.url));
}

const hasSitemapNow = (ctx: KitContext) => ctx.check("has_sitemap")?.status === "PASS";

function robots(ctx: KitContext): FixDraft | null {
  if (!ctx.origin) return null;
  const sitemap = hasSitemapNow(ctx) ? /served at (https?:\/\/\S+)\.?$/.exec(ctx.check("has_sitemap")?.evidence ?? "")?.[1] ?? `${ctx.origin}/sitemap.xml` : sitemapFix(ctx) ? `${ctx.origin}/sitemap.xml` : null;
  return {
    title: "robots.txt",
    why: "It tells search engines they may read the site and where its list of pages is.",
    appliesTo: ctx.open(["has_robots_txt"]),
    parts: [rootFile(ctx, "robots.txt", "text", `User-agent: *\nAllow: /\n${sitemap ? `\nSitemap: ${sitemap}\n` : ""}`)],
    confidence: "ready",
    mustCheck: [
      "This lets every page be listed. robots.txt is public and is not a way to hide a page: keep private pages behind sign-in.",
      ...(sitemap && !hasSitemapNow(ctx) ? ["It points at the sitemap from this kit, so publish both together."] : []),
    ],
    verify: [`curl ${ctx.origin}/robots.txt`],
  };
}

function sitemapFix(ctx: KitContext): FixDraft | null {
  const keys = ctx.open(["has_sitemap", "aeo_sitemap"]);
  if (hasSitemapNow(ctx) || keys.length === 0) return null;
  const pages = listedPages(ctx);
  if (pages.length === 0) return null;
  const more = Math.max(0, (ctx.facts?.linksFound ?? 0) - pages.length);
  return {
    title: `sitemap.xml with the ${pages.length === 1 ? "page" : `${pages.length} pages`} Pulse opened`,
    why: "A sitemap is how search engines find pages that few links lead to.",
    appliesTo: keys,
    parts: [rootFile(ctx, "sitemap.xml", "xml", [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...pages.map((p) => `  <url><loc>${xml(p.url)}</loc></url>`),
      "</urlset>",
      "",
    ].join("\n"))],
    confidence: "check first",
    mustCheck: [
      more > 0 ? `Pulse opened ${pages.length} pages and saw links to about ${more} more. Add the rest.` : "Pulse only knows the pages it could reach by link. Add any others.",
      ctx.stack === "next" ? "New pages will not add themselves. app/sitemap.ts can build this list from your content instead." : "New pages will not add themselves. Most frameworks and site builders have a setting or plugin that keeps this list for you.",
    ],
    verify: [`curl ${ctx.origin}/sitemap.xml`],
  };
}

function securityTxt(ctx: KitContext): FixDraft | null {
  if (!ctx.origin) return null;
  // RFC 9116 asks for less than a year ahead.
  const expires = new Date(Date.UTC(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth() + 11, ctx.now.getUTCDate())).toISOString();
  return {
    title: "security.txt",
    why: "It tells someone who finds a security problem where to report it, so they tell you and not the internet.",
    appliesTo: ctx.open(["security_txt"]),
    parts: [rootFile(ctx, ".well-known/security.txt", "text", `Contact: mailto:${PLACEHOLDER}\nExpires: ${expires}\nCanonical: ${ctx.origin}/.well-known/security.txt\n`)],
    confidence: "check first",
    mustCheck: [`Swap ${PLACEHOLDER} for an address someone reads. A shared one such as a security mailbox outlives any one person.`, `It expires on ${expires.slice(0, 10)}. Put a reminder in your calendar to renew it.`],
    verify: [`curl ${ctx.origin}/.well-known/security.txt`],
  };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const mdText = (s: string) => oneLine(s).replace(/[[\]\\]/g, "\\$&");

function llmsTxt(ctx: KitContext): FixDraft | null {
  const site = ctx.facts?.site;
  const name = site?.siteName ?? site?.title;
  const pages = listedPages(ctx).filter((p) => p.title);
  if (!ctx.origin || !name || pages.length === 0) return null;
  // One title or description used on every page tells a reader nothing: name the page by its address, and say the description once.
  const uses = (pick: (p: (typeof pages)[number]) => string | null, value: string | null) => pages.filter((p) => pick(p) === value).length;
  const label = (p: (typeof pages)[number]) => (uses((x) => x.title, p.title) > 1 && new URL(p.url).pathname !== "/" ? new URL(p.url).pathname : p.title!);
  const about = (p: (typeof pages)[number]) => (p.description && p.description !== site?.description && uses((x) => x.description, p.description) === 1 ? `: ${oneLine(p.description)}` : "");
  return {
    title: "llms.txt",
    why: "A short guide to the site for AI tools, in the site's own words. Few tools read it yet, so treat it as an extra.",
    appliesTo: ctx.open(["aeo_llms_txt", "aeo_repo_llms_txt"]),
    parts: [rootFile(ctx, "llms.txt", "markdown", [
      `# ${oneLine(name)}`,
      ...(site?.description ? ["", `> ${oneLine(site.description)}`] : []),
      "", "## Pages", "",
      ...pages.map((p) => `- [${mdText(label(p))}](${p.url})${about(p)}`),
      "",
    ].join("\n"))],
    confidence: "check first",
    mustCheck: ["The titles and descriptions are the ones on your pages. Read them through and drop pages that do not help someone understand what you do."],
    verify: [`curl ${ctx.origin}/llms.txt`],
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function notFoundPage(ctx: KitContext): FixDraft | null {
  if (!ctx.origin) return null;
  const facts = ctx.facts;
  const name = facts?.site?.siteName ?? null;
  const catchAll = facts?.missingPageStatus === 200 || /return 200|catch-all/i.test(ctx.check("custom_404_page")?.detail ?? "");
  const appliesTo = ctx.open(["custom_404_page", "vibe_no_custom_404"]);
  const probe = `curl -s -o /dev/null -w '%{http_code}\\n' ${ctx.origin}/no-such-page`;
  const why = catchAll
    ? "An address that does not exist answers as if it did, so search engines index pages that are not there and broken links go unnoticed."
    : "When Pulse asked for an address that does not exist, it found no page of the site's own. Someone who follows a broken link needs a way back in.";
  if (ctx.stack === "next") {
    const repo = facts?.repo;
    const paths = repo ? [...repo.files.map((f) => f.path), ...repo.otherFiles] : [];
    const src = paths.some((p) => p.startsWith("src/app/") || p.startsWith("src/pages/")) ? "src/" : "";
    const pagesRouter = paths.length > 0 && !paths.some((p) => /^(?:src\/)?app\//.test(p)) && paths.some((p) => /^(?:src\/)?pages\//.test(p));
    return {
      title: "A not-found page",
      why, appliesTo,
      parts: [{ kind: "file", file: {
        path: pagesRouter ? `${src}pages/404.tsx` : `${src}app/not-found.tsx`,
        language: "tsx", mode: "create",
        content: `import Link from "next/link";\n\nexport default function NotFound() {\n  return (\n    <main>\n      <h1>We can&apos;t find that page</h1>\n      <p>It may have moved, or the link may be wrong.</p>\n      <Link href="/">Go to the home page</Link>\n    </main>\n  );\n}\n`,
      } }],
      steps: catchAll && !pagesRouter ? ["Next.js sends a 404 status with this page by itself. If a [...slug] page or a rewrite catches every address, call notFound() there when it finds nothing to show."] : undefined,
      confidence: "check first",
      mustCheck: ["The page has no styling of its own. Give it your header and look."],
      verify: [`${probe}   # should say 404`],
    };
  }
  const html = `<!doctype html>\n<html lang="${facts?.site?.lang ?? facts?.site?.textLang ?? "en"}">\n  <head>\n    <meta charset="utf-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1">\n    <meta name="robots" content="noindex">\n    <title>Page not found${name ? ` | ${esc(name)}` : ""}</title>\n  </head>\n  <body>\n    <main>\n      <h1>We can't find that page</h1>\n      <p>It may have moved, or the link may be wrong.</p>\n      <p><a href="/">Go to the home page</a></p>\n    </main>\n  </body>\n</html>\n`;
  const where: Partial<Record<typeof ctx.stack, string>> = {
    nginx: "In the server block, make sure try_files ends in =404 for addresses that are not real, and add: error_page 404 /404.html;",
    apache: "Add to .htaccess: ErrorDocument 404 /404.html",
    netlify: "Netlify serves /404.html by itself, unless a rule in _redirects sends every address to index.html with a 200.",
    vercel: "Vercel serves /404.html by itself for a static site, unless a rewrite sends every address to index.html.",
    cloudflare: "Cloudflare Pages serves /404.html by itself. With that file there, it stops treating the site as a single-page app.",
    django: "Save it in your templates folder instead. Django uses 404.html by itself when DEBUG is False.",
    rails: "Rails serves public/404.html by itself in production.",
    laravel: "Save it as resources/views/errors/404.blade.php instead. Laravel uses it by itself.",
    caddy: "Add to the site block: handle_errors { rewrite * /404.html\\n file_server }",
    express: "Add after every other route: app.use((req, res) => res.status(404).sendFile(path.join(__dirname, \"public/404.html\")));",
  };
  return {
    title: "A not-found page",
    why, appliesTo,
    parts: [rootFile(ctx, "404.html", "html", html)],
    steps: [
      (where[ctx.stack] ?? "Set your host to show this page, with a 404 status, for any address that does not exist.").replace("\\n", " ; "),
      ...(catchAll ? ["If this is a single-page app, the server cannot tell a real screen from a wrong address. Send a 404 for addresses that match none of your routes, or have the app add <meta name=\"robots\" content=\"noindex\"> when it shows its own not-found screen."] : []),
    ],
    confidence: "check first",
    mustCheck: ["The page has no styling of its own. Give it your header and look."],
    verify: [`${probe}   # should say 404`],
  };
}

const HEADER_STACKS = SUPPORTS.headers;

export const WEB_GENERATORS: Generator[] = [
  { id: "hsts", keys: ["hsts_header"], stacks: HEADER_STACKS, build: hsts },
  { id: "csp", keys: ["csp_header"], stacks: HEADER_STACKS, build: csp },
  { id: "framing", keys: ["x_frame_options", "csp_frame_ancestors"], stacks: HEADER_STACKS, build: framing },
  { id: "nosniff", keys: ["x_content_type_options"], stacks: HEADER_STACKS, build: nosniff },
  { id: "referrer-policy", keys: ["referrer_policy"], stacks: HEADER_STACKS, build: referrer },
  { id: "permissions-policy", keys: ["permissions_policy"], stacks: HEADER_STACKS, build: permissions },
  { id: "opener-policy", keys: ["cross_origin_opener_policy"], stacks: HEADER_STACKS, build: opener },
  { id: "cookies", keys: ["secure_cookie_attributes", "session_cookie_httponly", "session_cookie_samesite"], stacks: SUPPORTS.cookies, build: cookies },
  { id: "django-settings", keys: ["svc_django_ssl_redirect", "svc_django_hsts", "svc_django_secure_cookies", "svc_django_content_type_nosniff"], build: djangoSettings },
  { id: "hide-server", keys: ["server_header_leakage", "no_server_version", "no_x_powered_by"], stacks: SUPPORTS["hide-server"], build: hideServer },
  { id: "asset-cache", keys: ["immutable_cache_assets"], stacks: SUPPORTS["folder-headers"], build: assetCache },
  { id: "page-cache", keys: ["caching_headers"], stacks: SUPPORTS["html-cache"], build: pageCache },
  { id: "compression", keys: ["compression"], stacks: SUPPORTS.compression, build: compression },
  { id: "robots", keys: ["has_robots_txt"], build: robots },
  { id: "sitemap", keys: ["has_sitemap", "aeo_sitemap"], build: sitemapFix },
  { id: "security-txt", keys: ["security_txt"], build: securityTxt },
  { id: "llms-txt", keys: ["aeo_llms_txt", "aeo_repo_llms_txt"], build: llmsTxt },
  { id: "not-found", keys: ["custom_404_page", "vibe_no_custom_404"], stacks: (Object.keys(STACKS) as (keyof typeof STACKS)[]).filter((s) => s !== "builder"), build: notFoundPage },
];
