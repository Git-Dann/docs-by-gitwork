/** A Content-Security-Policy written from what the page was seen to load. */

import type { ResourceOrigins } from "./facts";

export type Directive = [name: string, sources: string[]];

/**
 * Services that move between hosts, with the hosts their own documentation asks for. Added only
 * when the page was seen loading that service, so the policy never allows a company that is not there.
 */
const VENDORS: { seen: RegExp; name: string; add: Partial<Record<"script" | "img" | "connect" | "frame", string[]>> }[] = [
  {
    name: "Google Analytics and Tag Manager",
    seen: /^https:\/\/(?:[\w-]+\.)*(?:googletagmanager|google-analytics)\.com$/,
    add: {
      script: ["https://*.googletagmanager.com"],
      img: ["https://*.google-analytics.com", "https://*.googletagmanager.com"],
      connect: ["https://*.google-analytics.com", "https://*.analytics.google.com", "https://*.googletagmanager.com"],
    },
  },
  {
    name: "Stripe",
    seen: /^https:\/\/js\.stripe\.com$/,
    add: { script: ["https://js.stripe.com"], connect: ["https://api.stripe.com"], frame: ["https://js.stripe.com", "https://hooks.stripe.com"] },
  },
];

const covers = (wild: string, origin: string) => {
  const m = /^(https?|wss?):\/\/\*\.(.+)$/.exec(wild);
  return Boolean(m) && wild !== origin && origin.startsWith(`${m![1]}://`) && origin.endsWith(`.${m![2]}`);
};

/** Valid, de-duplicated and sorted, without anything a wildcard beside it already allows. */
function tidy(origins: string[]): string[] {
  const valid = [...new Set(origins)].filter((o) => /^(?:https?|wss?):\/\/(?:\*\.)?[a-z0-9.-]+(?::\d+)?$/i.test(o) || o === "data:" || o === "blob:");
  return valid
    .filter((o) => !valid.some((w) => covers(w, o)))
    .sort((a, b) => Number(a.endsWith(":")) - Number(b.endsWith(":")) || a.localeCompare(b));
}

export interface CspPlan {
  directives: Directive[];
  policy: string;
  /** How inline scripts are allowed: by hash, by 'unsafe-inline', or there are none. */
  inline: "hashes" | "unsafe-inline" | "none";
  vendors: string[];
}

/** Frameworks that write different inline scripts into every page, so a list of hashes cannot hold. */
export function writesInlineScripts(tech: string[]): boolean {
  return /next\.js|nuxt|sveltekit|remix|gatsby|astro|framer|webflow|shopify|wix|squarespace/i.test(tech.join(" "));
}

export function planCsp(o: ResourceOrigins, opts: { tech?: string[]; framing?: string[] } = {}): CspPlan {
  const all = [...o.script, ...o.img, ...o.connect, ...o.frame];
  const vendors = VENDORS.filter((v) => all.some((x) => v.seen.test(x)));
  const plus = (k: "script" | "img" | "connect" | "frame") => vendors.flatMap((v) => v.add[k] ?? []);
  const others = (list: string[]) => tidy(list.filter((x) => x !== o.self));

  const inline: CspPlan["inline"] = o.inlineScripts === 0 && o.inlineHandlers === 0
    ? "none"
    : o.inlineScriptHashes?.length && o.inlineHandlers === 0 && !writesInlineScripts(opts.tech ?? []) ? "hashes" : "unsafe-inline";

  const directives: Directive[] = [
    ["default-src", ["'self'"]],
    ["script-src", [
      "'self'",
      ...(inline === "hashes" ? o.inlineScriptHashes!.map((h) => `'${h}'`) : inline === "unsafe-inline" ? ["'unsafe-inline'"] : []),
      ...(o.wasm ? ["'wasm-unsafe-eval'"] : []),
      ...others([...o.script, ...plus("script")]),
    ]],
    ["style-src", ["'self'", ...(o.inlineStyles > 0 ? ["'unsafe-inline'"] : []), ...others(o.style)]],
    ["img-src", ["'self'", ...others([...o.img, ...plus("img")])]],
    ["font-src", ["'self'", ...others(o.font)]],
    ["connect-src", ["'self'", ...others([...o.connect, ...plus("connect")])]],
  ];
  const optional = (name: string, list: string[]) => { const s = others(list); if (s.length > 0) directives.push([name, ["'self'", ...s]]); };
  optional("media-src", o.media);
  optional("frame-src", [...o.frame, ...plus("frame")]);
  optional("worker-src", o.worker);
  optional("manifest-src", o.manifest);
  directives.push(
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'", ...others(o.form)]],
    ["frame-ancestors", opts.framing ?? ["'self'"]],
  );
  return { directives, policy: serialise(directives), inline, vendors: vendors.map((v) => v.name) };
}

export function serialise(directives: Directive[]): string {
  return directives.map(([n, s]) => [n, ...s].join(" ")).join("; ");
}

export function parsePolicy(policy: string): Directive[] {
  const seen = new Set<string>();
  return policy.split(";").map((d) => d.trim().split(/\s+/).filter(Boolean)).filter((d) => d.length > 0)
    .map(([n, ...s]) => [n!.toLowerCase(), s] as Directive)
    // Browsers keep the first of a repeated directive.
    .filter(([n]) => !seen.has(n) && Boolean(seen.add(n)));
}

const SOURCE = /^(?:\*|'(?:self|none|unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic|report-sample|wasm-unsafe-eval|inline-speculation-rules)'|'nonce-[A-Za-z0-9+/_-]+={0,2}'|'sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}'|[a-z][a-z0-9+.-]*:|(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\*\.)?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*(?::(?:\d+|\*))?(?:\/[^\s;,]*)?)$/i;

/** What is wrong with a policy by the CSP grammar, or an empty list. */
export function policyProblems(policy: string): string[] {
  const out: string[] = [];
  if (/[\r\n,]/.test(policy)) out.push("a header value cannot hold a line break, and a comma starts a second policy");
  for (const [name, sources] of parsePolicy(policy)) {
    if (!/^[a-z][a-z-]*$/.test(name)) out.push(`"${name}" is not a directive name`);
    if (sources.length > 1 && sources.includes("'none'")) out.push(`${name} mixes 'none' with other sources`);
    if (!/-(?:src|ancestors|action|uri)$|^base-uri$|-src-(?:elem|attr)$/.test(name) || /^report-/.test(name)) continue;
    for (const s of sources) if (!SOURCE.test(s)) out.push(`${name} has an invalid source ${s}`);
  }
  return out;
}
