import type { FixFacts } from "./facts";
import type { KitScan } from "./types";

export const STACKS = {
  next: "Next.js",
  nuxt: "Nuxt",
  express: "Express",
  django: "Django",
  rails: "Rails",
  laravel: "Laravel",
  vercel: "Vercel",
  netlify: "Netlify",
  cloudflare: "Cloudflare Pages",
  nginx: "nginx",
  apache: "Apache",
  caddy: "Caddy",
  builder: "Site builder",
  generic: "Anything else",
} as const;
export type StackId = keyof typeof STACKS;

const FRAMEWORKS: StackId[] = ["next", "nuxt", "express", "django", "rails", "laravel"];
const HOSTS: StackId[] = ["vercel", "netlify", "cloudflare"];
const SERVERS: StackId[] = ["nginx", "apache", "caddy"];

/** Site builders that decide the response headers themselves. */
const BUILDERS: [RegExp, string][] = [
  [/framer/i, "Framer"], [/webflow/i, "Webflow"], [/squarespace/i, "Squarespace"],
  [/\bwix\b|pepyaka/i, "Wix"], [/shopify/i, "Shopify"],
];

export function builderName(scan: KitScan): string | null {
  const said = [...(scan.techStack ?? []), scan.facts?.site?.headers.server ?? "", scan.facts?.site?.headers["powered-by"] ?? ""].join(" ");
  return BUILDERS.find(([re]) => re.test(said))?.[1] ?? null;
}

/** What the scan shows the product runs on, the best place to make a header change first. */
export function detectStacks(scan: KitScan): StackId[] {
  const tech = (scan.techStack ?? []).join(" | ").toLowerCase();
  const h = scan.facts?.site?.headers ?? {};
  const server = (h.server ?? "").toLowerCase();
  const repo = scan.facts?.repo;
  const has = (path: RegExp) => Boolean(repo && [...repo.files.map((f) => f.path), ...repo.otherFiles].some((p) => path.test(p)));
  const framework = (re: RegExp) => re.test(tech) || Boolean(repo?.frameworks.some((f) => re.test(f.toLowerCase())));
  const found: StackId[] = [];
  if (builderName(scan)) return ["builder"];
  if (framework(/next\.js/)) found.push("next");
  else if (framework(/nuxt/)) found.push("nuxt");
  if (framework(/django/)) found.push("django");
  if (framework(/\brails\b/)) found.push("rails");
  if (framework(/laravel/)) found.push("laravel");
  if (found.length === 0 && (framework(/express/) || (h["x-powered-by"] ?? "").toLowerCase() === "express")) found.push("express");
  if (tech.includes("vercel") || server.includes("vercel") || h["x-vercel-id"] || has(/^vercel\.json$/)) found.push("vercel");
  if (tech.includes("netlify") || server.includes("netlify") || h["x-nf-request-id"] || has(/^netlify\.toml$/)) found.push("netlify");
  if (has(/(^|\/)(nginx|default)\.conf$/i) || server.includes("nginx") || /\bnginx\b/.test(tech)) found.push("nginx");
  if (server.includes("apache") || /\bapache\b/.test(tech) || has(/(^|\/)\.htaccess$/)) found.push("apache");
  if (server.includes("caddy") || has(/(^|\/)Caddyfile$/)) found.push("caddy");
  // Cloudflare in front of a server is far more common than Cloudflare Pages, and `_headers` only
  // works on Pages, so it leads only when nothing else explains the site.
  if (server.includes("cloudflare") || tech.includes("cloudflare")) found.push("cloudflare");
  return [...new Set(found)];
}

/**
 * The stacks to offer, the detected ones first. A framework we recognise rules the other
 * frameworks out, and a host we recognise rules the other hosts out.
 */
export function offeredStacks(detected: StackId[], supported: readonly StackId[]): StackId[] {
  if (detected.includes("builder")) return ["builder"];
  const anyOf = (group: StackId[]) => group.some((s) => detected.includes(s));
  const rest = (Object.keys(STACKS) as StackId[]).filter((s) => {
    if (detected.includes(s)) return false;
    if (s === "builder") return false;
    if (FRAMEWORKS.includes(s)) return !anyOf(FRAMEWORKS) && !anyOf(HOSTS);
    if (HOSTS.includes(s)) return !anyOf(HOSTS) && !anyOf(SERVERS);
    if (SERVERS.includes(s)) return !anyOf(HOSTS) && !anyOf(SERVERS);
    return true;
  });
  return [...detected, ...rest].filter((s) => supported.includes(s));
}

/** Where files that are served as they are go. */
export function publicDir(stack: StackId, facts: FixFacts | null, tech: string[] = []): { dir: string; sure: boolean } {
  const said = [...tech, ...(facts?.repo?.frameworks ?? [])].join(" ").toLowerCase();
  if (/sveltekit|gatsby/.test(said)) return { dir: "static/", sure: true };
  if (stack === "next" || stack === "nuxt" || stack === "rails" || stack === "laravel") return { dir: "public/", sure: true };
  if (/next\.js|nuxt|astro|vite|remix|\breact\b|\bvue\b/.test(said)) return { dir: "public/", sure: true };
  return { dir: "", sure: false };
}
