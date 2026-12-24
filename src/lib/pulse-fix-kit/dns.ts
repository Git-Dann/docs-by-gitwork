/**
 * DNS records for mail and certificates, written from the records the domain has now.
 *
 * Two rules run through all of it. A domain may publish one SPF and one DMARC record, so an
 * existing record is edited, never joined by a second; and an edit keeps every sender and tag
 * already there, so it can only be as strict as before or stricter.
 */

import type { DnsFacts } from "./facts";
import { PLACEHOLDER, type DnsRecord, type FixDraft, type Generator, type KitContext } from "./types";

// ── Record syntax ─────────────────────────────────────────────────────────────

/** DNS holds text in strings of at most 255 bytes; a longer value is written as several, in quotes. */
export function txtStrings(value: string): string[] {
  const out: string[] = [];
  let part = "";
  for (const ch of value) {
    if (new TextEncoder().encode(part + ch).length > 255) { out.push(part); part = ""; }
    part += ch;
  }
  return [...out, part];
}

/** As a zone file or a provider that asks for quotes wants it. */
export function txtQuoted(value: string): string {
  return txtStrings(value).map((s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ");
}

export const isSpf = (r: string) => /^v=spf1(?:\s|$)/i.test(r);

/**
 * Terms that cost a receiver a DNS lookup, of which one check allows ten (RFC 7208 §4.6.4). This
 * is the record's own terms; the includes inside them are counted by server/pulse-checks/
 * spf-lookups.ts, whose total arrives as `DnsFacts.spfLookups`.
 */
export function lookupTerms(spf: string): string[] {
  const terms = spf.trim().split(/\s+/).slice(1);
  // Nothing after `all` is read, and `redirect=` counts only when there is no `all`.
  const all = terms.findIndex((t) => /^[+?~-]?all$/i.test(t));
  return terms.filter((t, i) => (/^redirect=/i.test(t) ? all < 0 : (all < 0 || i < all) && /^[+?~-]?(?:include:|a(?:[:/]|$)|mx(?:[:/]|$)|ptr(?::|$)|exists:)/i.test(t)));
}

/** `lookups` is the full count for this record, includes inside includes and all, when it is known. */
export function spfProblems(spf: string, lookups: number | null = null): string[] {
  const out: string[] = [];
  if (!isSpf(spf)) return ["does not start with v=spf1"];
  const terms = spf.trim().split(/\s+/).slice(1);
  const term = /^(?:[+?~-]?(?:all|include:[\w.%{}-]+|a(?::[\w.%{}-]+)?(?:\/\d{1,3})?(?:\/\/\d{1,3})?|mx(?::[\w.%{}-]+)?(?:\/\d{1,3})?(?:\/\/\d{1,3})?|ptr(?::[\w.-]+)?|ip4:\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?|ip6:[0-9a-f:.]+(?:\/\d{1,3})?|exists:\S+)|(?:redirect|exp)=[\w.%{}-]+)$/i;
  for (const t of terms) if (!term.test(t)) out.push(`"${t}" is not an SPF term`);
  const all = terms.findIndex((t) => /^[+?~-]?all$/i.test(t));
  if (all >= 0 && terms.slice(all + 1).some((t) => !/=/.test(t))) out.push("terms after `all` are never read");
  if ((lookups ?? lookupTerms(spf).length) > 10) out.push("needs more than 10 DNS lookups");
  return out;
}

export function dmarcTags(record: string): [string, string][] {
  return record.split(";").map((t) => t.trim()).filter(Boolean).map((t) => {
    const at = t.indexOf("=");
    return [t.slice(0, at).trim().toLowerCase(), t.slice(at + 1).trim()] as [string, string];
  });
}

export function dmarcProblems(record: string): string[] {
  const tags = dmarcTags(record);
  const out: string[] = [];
  if (tags[0]?.[0] !== "v" || tags[0]?.[1] !== "DMARC1") out.push("v=DMARC1 must come first");
  const p = tags.find(([k]) => k === "p")?.[1];
  if (!p || !/^(?:none|quarantine|reject)$/i.test(p)) out.push("p must be none, quarantine or reject");
  for (const [k] of tags) if (!/^(?:v|p|sp|np|rua|ruf|adkim|aspf|pct|fo|rf|ri|psd|t)$/.test(k)) out.push(`unknown tag ${k}`);
  if (new Set(tags.map(([k]) => k)).size !== tags.length) out.push("a tag is repeated");
  return out;
}

const writeTags = (tags: [string, string][]) => tags.map(([k, v]) => `${k}=${v}`).join("; ");

function setTag(tags: [string, string][], key: string, value: string | null, after = "p"): [string, string][] {
  const rest = tags.filter(([k]) => k !== key);
  if (value === null) return rest;
  if (tags.some(([k]) => k === key)) return tags.map(([k, v]) => [k, k === key ? value : v]);
  const at = rest.findIndex(([k]) => k === after);
  return [...rest.slice(0, at + 1), [key, value], ...rest.slice(at + 1)];
}

// ── Who sends for the domain ──────────────────────────────────────────────────

/** Mail hosts whose MX says who also sends, with the include each one documents. */
const MAILBOXES: [mx: RegExp, name: string, include: string][] = [
  [/(?:^|\.)(?:google|googlemail)\.com$/, "Google Workspace", "_spf.google.com"],
  [/\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/, "Microsoft 365", "spf.protection.outlook.com"],
  [/(?:^|\.)messagingengine\.com$/, "Fastmail", "spf.messagingengine.com"],
  [/(?:^|\.)protonmail\.ch$/, "Proton Mail", "_spf.protonmail.ch"],
  [/(?:^|\.)mail\.icloud\.com$/, "iCloud Mail", "icloud.com"],
];

export function mxHosts(mx: string[] | null): string[] {
  return (mx ?? []).map((r) => r.trim().split(/\s+/).pop()!.replace(/\.$/, "").toLowerCase()).filter(Boolean);
}

const nullMx = (mx: string[] | null) => Boolean(mx && mx.length > 0 && mx.every((r) => /^\s*0\s+\.\s*$/.test(r)));

function mailbox(mx: string[] | null) {
  return MAILBOXES.find(([re]) => mxHosts(mx).some((h) => re.test(h))) ?? null;
}

/** True when the scanned host is a name of its own under the domain, not the domain or its www. */
const isSubdomain = (d: DnsFacts) => d.host !== d.domain && d.host !== `www.${d.domain}`;

const signsWith = (d: DnsFacts) => d.dkim && d.dkim.length > 0
  ? [`${d.dkim.join(" and ")} already ${d.dkim.length === 1 ? "signs" : "sign"} mail for ${d.domain}. Most sending services use their own bounce address, so they need no entry here; check each one's DNS page.`]
  : [];

const PROPAGATE = "DNS changes can take up to an hour to show everywhere.";

// ── SPF ───────────────────────────────────────────────────────────────────────

function spfFix(ctx: KitContext): FixDraft | null {
  const d = ctx.facts?.dns;
  const keys = ctx.open(["spf_record", "spf_single_record", "spf_hardfail"]);
  if (!d) return null;
  // Only the scanned name's own record is asked about, and SPF is not inherited.
  const sub = isSubdomain(d);
  const name = sub ? d.host : d.domain;
  const existing = sub ? d.hostSpf : d.spf;
  const mx = sub ? d.hostMx : d.mx;
  if (existing === null || mx === null) return null;
  const verify = [`dig +short TXT ${name} | grep spf1`];

  if (existing.length === 0) {
    const box = mailbox(mx);
    if (!box && !nullMx(mx) && mx.length > 0) {
      return {
        title: "SPF record",
        why: `${name} receives mail at ${mxHosts(mx).slice(0, 2).join(" and ")} but does not say who may send as it, so anyone can.`,
        appliesTo: keys,
        dns: [{ type: "TXT", name, value: `v=spf1 include:${PLACEHOLDER} ~all`, action: "add" }],
        confidence: "check first",
        mustCheck: [
          `Swap ${PLACEHOLDER} for the include your mail provider gives. Pulse did not recognise ${mxHosts(mx)[0]}. Search its help for "SPF".`,
          ...signsWith(d),
          "Add an include for every other service that sends as this domain, such as your help desk or newsletter tool. One it leaves out may land in spam.",
        ],
        verify,
      };
    }
    if (!box) {
      // No mail is received here, so the honest record says that nothing is sent either.
      return {
        title: "SPF record that says no mail comes from here",
        why: `${name} has no mail server and no SPF record, so a message pretending to be from it is not marked as fake.`,
        appliesTo: keys,
        dns: [{ type: "TXT", name, value: "v=spf1 -all", action: "add" }],
        confidence: "check first",
        mustCheck: [`Use this only if nothing sends mail with a from address at ${name}. If your app or a newsletter does, start from the record that service gives you instead.`, ...signsWith(d)],
        verify,
        caution: `This tells every mail provider to refuse mail from ${name}.`,
      };
    }
    return {
      title: `SPF record for ${box[1]}`,
      why: `Mail for ${name} is handled by ${box[1]}, but nothing says that ${box[1]} is allowed to send as it.`,
      appliesTo: keys,
      dns: [{ type: "TXT", name, value: `v=spf1 include:${box[2]} ~all`, action: "add" }],
      confidence: "check first",
      mustCheck: [
        `This allows ${box[1]} and nobody else. Add an include for every other service that sends as ${name}, such as your help desk or newsletter tool.`,
        ...signsWith(d),
        "It ends in ~all, which marks other mail as suspicious without refusing it. That is the safe place to start.",
      ],
      verify,
    };
  }

  if (existing.length > 1) {
    // Everything any of the records allows, once, ending with the strictest `all` among them.
    const terms = existing.flatMap((r) => r.trim().split(/\s+/).slice(1));
    if (terms.some((t) => /^(?:redirect|exp)=/i.test(t))) return null;
    const alls = terms.filter((t) => /^[+?~-]?all$/i.test(t)).map((t) => (/^all$/i.test(t) ? "+all" : t.toLowerCase()));
    const strictest = ["-all", "~all"].find((a) => alls.includes(a)) ?? "~all";
    const kept = [...new Set(terms.filter((t) => !/^[+?~-]?all$/i.test(t)))];
    const value = ["v=spf1", ...kept, strictest].join(" ");
    const tooMany = spfProblems(value).includes("needs more than 10 DNS lookups");
    return {
      title: "One SPF record instead of several",
      why: `${name} publishes ${existing.length} SPF records. Receivers treat more than one as an error and ignore them all, so the domain is not protected.`,
      appliesTo: keys,
      dns: [{ type: "TXT", name, value, action: "replace", replaces: existing.join("\n") }],
      steps: [`Delete all ${existing.length} v=spf1 records at ${name}, then add this one. Leave every other TXT record alone.`],
      confidence: tooMany ? "check first" : "ready",
      mustCheck: tooMany
        ? ["Together the records need more than the 10 lookups allowed. Remove the includes for services you no longer use."]
        : lookupTerms(value).length > 3 ? ["An include often holds others inside it, and mail servers stop at 10 lookups. Scan again once this is in place: Pulse counts them all."] : [],
      verify,
    };
  }

  // One record that ends too softly. Changing the ending does nothing for a record that needs too
  // many lookups or leads nowhere (`spf_record`): which sender to drop is the owner's to say.
  if (!keys.includes("spf_hardfail")) return null;
  const record = existing[0]!.trim();
  const overLimit = spfProblems(record, d.spfLookups).includes("needs more than 10 DNS lookups");
  if (/(?:^|\s)redirect=/i.test(record)) return null;
  const now = /(?:^|\s)([+?~-]?all)(?=\s|$)/i.exec(record)?.[1]?.toLowerCase() ?? null;
  if (now === "-all") return null;
  const to = now === "~all" ? "-all" : "~all";
  const value = now === null ? `${record} ${to}` : record.replace(/(^|\s)[+?~-]?all(?=\s|$)/i, `$1${to}`);
  return {
    title: to === "-all" ? "SPF record that refuses unknown senders" : "SPF record that marks unknown senders",
    why: now === "~all"
      ? "The record marks mail from unknown senders as suspicious rather than refusing it."
      : `The record ${now ? `ends in ${now}` : "has no ending"}, which lets anyone send as ${name}.`,
    appliesTo: keys.filter((k) => k !== "spf_record"),
    dns: [{ type: "TXT", name, value, action: "replace", replaces: record }],
    confidence: "check first",
    mustCheck: [
      "Every sender already in your record is kept. Make sure nothing else sends as this domain before you change the ending.",
      ...(to === "-all" ? ["Turning DMARC up to quarantine or reject does the same job more gently, and Pulse accepts either. With DMARC enforced, ~all is the better ending."] : ["This is the safe step up. Pulse will still ask for -all, or an enforcing DMARC policy, after it."]),
      ...(overLimit ? [`The record already needs ${d.spfLookups} DNS lookups and only 10 are allowed, so receivers may be ignoring it. Remove includes you no longer use.`] : []),
    ],
    verify,
    ...(to === "-all" ? { caution: "Mail from a service missing from this record will be refused, including some forwarded mail." } : {}),
  };
}

// ── DMARC ─────────────────────────────────────────────────────────────────────

const RUA = `mailto:${PLACEHOLDER}`;
const RUA_CHECK = `Swap ${PLACEHOLDER} for the address the reports should go to. They are daily XML files, so use a mailbox or report service made for them. If that address is on another domain, that domain has to agree by publishing a record of its own.`;

function dmarcFix(ctx: KitContext): FixDraft | null {
  const d = ctx.facts?.dns;
  const keys = ctx.open(["dmarc_record", "dmarc_quarantine_reject", "dmarc_full_coverage", "dmarc_aggregate_reporting"]);
  if (!d || d.dmarc === null) return null;
  // The domain's own record also covers every subdomain, so that is the one to publish or edit.
  const name = `_dmarc.${d.domain}`;
  const verify = [`dig +short TXT ${name}`];
  if (d.dmarc.length > 1) {
    return {
      title: "One DMARC record instead of several",
      why: `${name} has ${d.dmarc.length} DMARC records, and receivers ignore them all when there is more than one.`,
      appliesTo: keys,
      steps: [`Keep one of these and delete the rest:\n${d.dmarc.join("\n")}`],
      confidence: "check first",
      mustCheck: ["Keep the strictest one that also has your report address in rua=."],
      verify,
    };
  }
  if (d.dmarc.length === 0) {
    return {
      title: "DMARC record, watching first",
      why: `Nothing tells mail providers what to do with a message that pretends to be from ${d.domain}. This starts by asking for reports and changes nothing about delivery.`,
      appliesTo: keys,
      dns: [{ type: "TXT", name, value: `v=DMARC1; p=none; rua=${RUA}`, action: "add" }],
      steps: [
        "Publish this record and leave it for two weeks.",
        "Read the reports. Every service that really sends for you should show as passing SPF or DKIM for your domain. Set up the ones that do not.",
        "Change p=none to p=quarantine, so failing mail goes to spam. Then, when the reports stay clean, to p=reject.",
      ],
      confidence: "check first",
      mustCheck: [RUA_CHECK, "Pulse will keep asking for a stricter policy until the record says quarantine or reject. Do not skip the two weeks: going straight there can lose real mail."],
      verify,
    };
  }

  const record = d.dmarc[0]!;
  const tags = dmarcTags(record);
  const get = (k: string) => tags.find(([x]) => x === k)?.[1] ?? null;
  if (!get("p")) return null;
  let next = tags;
  const mustCheck: string[] = [];
  let caution: string | undefined;
  if (keys.includes("dmarc_aggregate_reporting") && !/mailto:/i.test(get("rua") ?? "")) {
    next = setTag(next, "rua", RUA);
    mustCheck.push(RUA_CHECK);
  }
  const governs = isSubdomain(d) && get("sp") ? "sp" : "p";
  const soft = /^none$/i.test(get(governs) ?? "");
  // Reports first: enforcing without having read any is how real mail gets lost.
  if (keys.includes("dmarc_quarantine_reject") && soft && next === tags) {
    next = setTag(next, governs, "quarantine");
    if (governs === "p" && /^none$/i.test(get("sp") ?? "")) mustCheck.push("Subdomains keep sp=none. Change that too once you know what sends from them.");
    mustCheck.push("Do this only after reading at least two weeks of reports and seeing every real sender pass. If you have none yet, read those first.");
    caution = "Mail from any service that fails both SPF and DKIM for your domain will go to spam.";
  }
  if (keys.includes("dmarc_full_coverage") && Number(get("pct") ?? 100) < 100 && !soft) {
    next = setTag(next, "pct", null);
    mustCheck.push(`The policy covered ${get("pct")}% of mail; without pct it covers all of it. Check the reports for real senders that fail before you widen it.`);
    caution ??= "The policy starts applying to all mail, not a share of it.";
  }
  if (next === tags) return null;
  return {
    title: caution ? "Stricter DMARC record" : "DMARC record with reports",
    why: caution
      ? `The DMARC record for ${d.domain} does not yet act on all the mail that pretends to be from it.`
      : `The DMARC record for ${d.domain} has no report address, so nobody can see who sends as it or whether a stricter policy is safe.`,
    appliesTo: keys,
    dns: [{ type: "TXT", name, value: writeTags(next), action: "replace", replaces: record }],
    steps: caution && governs === "p" && soft ? ["When reports stay clean for another two weeks, change p=quarantine to p=reject."] : undefined,
    confidence: "check first",
    mustCheck: [...mustCheck, "Every other setting in your record is kept as it is."],
    verify,
    ...(caution ? { caution } : {}),
  };
}

// ── CAA ───────────────────────────────────────────────────────────────────────

/** The name each certificate authority documents for CAA, by the organisation on its certificates. */
const AUTHORITIES: [issuer: RegExp, name: string, caa: string][] = [
  [/let'?s encrypt|internet security research group/i, "Let's Encrypt", "letsencrypt.org"],
  [/google trust services/i, "Google Trust Services", "pki.goog"],
  [/^amazon/i, "Amazon", "amazon.com"],
  [/digicert|geotrust|rapidssl|thawte/i, "DigiCert", "digicert.com"],
  [/sectigo|comodo|zerossl/i, "Sectigo", "sectigo.com"],
  [/globalsign/i, "GlobalSign", "globalsign.com"],
  [/ssl\.com|ssl corp/i, "SSL.com", "ssl.com"],
  [/godaddy|starfield/i, "GoDaddy", "godaddy.com"],
  [/entrust/i, "Entrust", "entrust.net"],
];

export function authorityFor(issuer: string | null | undefined) {
  const hit = AUTHORITIES.find(([re]) => re.test(issuer ?? ""));
  return hit ? { name: hit[1], caa: hit[2] } : null;
}

export const caaValueOk = (v: string) => /^(?:0|128) (?:issue|issuewild|iodef) "(?:[a-z0-9.-]+|;|mailto:[^"\s]+)"$/.test(v);

function caaFix(ctx: KitContext): FixDraft | null {
  const d = ctx.facts?.dns;
  if (!d || d.caa === null || d.caa.length > 0) return null;
  const ca = authorityFor(d.certificateIssuer);
  if (!ca) return null;
  // Cloudflare renews through whichever of its authorities it picks, so naming one would break renewals.
  const h = ctx.facts?.site?.headers ?? {};
  const cloudflare = /cloudflare/i.test(h.server ?? "");
  const issuers = cloudflare ? [...new Set([ca.caa, "letsencrypt.org", "pki.goog", "ssl.com", "sectigo.com"])] : [ca.caa];
  return {
    title: "CAA record",
    why: `Any certificate authority in the world can issue a certificate for ${d.domain}. This limits it to ${cloudflare ? "the ones Cloudflare uses" : `${ca.name}, which issued the one you use now`}.`,
    appliesTo: ctx.open(["caa_dns_record"]),
    dns: issuers.map((i): DnsRecord => ({ type: "CAA", name: d.domain, value: `0 issue "${i}"`, action: "add" })),
    confidence: "check first",
    mustCheck: [
      `It covers every name under ${d.domain}. List all your subdomains and add an entry for any other authority they use, such as a hosted help centre or shop.`,
      cloudflare
        ? "Cloudflare picks the authority, so all of its usual ones are listed. If your DNS is on Cloudflare it may add these for you."
        : "If your host renews certificates for you, check its help page: some switch between two authorities, and both have to be here.",
    ],
    verify: [`dig +short CAA ${d.domain}`],
    caution: "If an authority you use is missing, its next renewal fails and the site shows a security warning.",
  };
}

// ── MTA-STS and TLS-RPT ───────────────────────────────────────────────────────

function mtaStsFix(ctx: KitContext): FixDraft | null {
  const d = ctx.facts?.dns;
  if (!d || isSubdomain(d) || d.mtaSts === null || d.mtaSts.some((r) => /v=STSv1/i.test(r)) || nullMx(d.mx)) return null;
  const hosts = mxHosts(d.mx);
  if (hosts.length === 0) return null;
  const id = ctx.now.toISOString().replace(/\D/g, "").slice(0, 14);
  return {
    title: "MTA-STS, testing first",
    why: `It makes other mail servers use an encrypted connection when they deliver to ${d.domain}.`,
    appliesTo: ctx.open(["mta_sts_policy"]),
    parts: [{
      kind: "file",
      file: {
        path: "mta-sts/.well-known/mta-sts.txt",
        language: "text",
        mode: "create",
        note: `Serve it at https://mta-sts.${d.domain}/.well-known/mta-sts.txt, as plain text, with a valid certificate and no redirect.`,
        content: ["version: STSv1", "mode: testing", ...hosts.map((h) => `mx: ${h}`), "max_age: 86400", ""].join("\r\n"),
      },
    }],
    dns: [{ type: "TXT", name: `_mta-sts.${d.domain}`, value: `v=STSv1; id=${id}`, action: "add" }],
    steps: [
      `Point mta-sts.${d.domain} at somewhere that can serve one small file, and put the policy file there.`,
      "Add the TXT record.",
      "Leave it on testing for two weeks with a TLS-RPT record in place, and read the reports.",
      "Then change mode to enforce, raise max_age to 604800, and change the id in the TXT record to any new value.",
    ],
    confidence: "check first",
    mustCheck: ["The mx lines are the mail servers your domain lists today. If you change mail provider, change this file first."],
    verify: [`dig +short TXT _mta-sts.${d.domain}`, `curl https://mta-sts.${d.domain}/.well-known/mta-sts.txt`],
    caution: "In enforce mode, a mail server missing from the file stops receiving mail from providers that check.",
  };
}

function tlsRptFix(ctx: KitContext): FixDraft | null {
  const d = ctx.facts?.dns;
  if (!d || isSubdomain(d) || d.tlsRpt === null || nullMx(d.mx) || mxHosts(d.mx).length === 0) return null;
  const existing = d.tlsRpt.find((r) => /v=TLSRPTv1/i.test(r)) ?? null;
  if (existing && /rua=\s*(?:mailto|https):/i.test(existing)) return null;
  return {
    title: "TLS-RPT record",
    why: "It asks other mail servers to tell you when they could not deliver to you over an encrypted connection.",
    appliesTo: ctx.open(["tls_rpt_record", "tls_rpt_destination"]),
    dns: [{ type: "TXT", name: `_smtp._tls.${d.domain}`, value: `v=TLSRPTv1; rua=${RUA}`, action: existing ? "replace" : "add", ...(existing ? { replaces: existing } : {}) }],
    confidence: "check first",
    mustCheck: [`Swap ${PLACEHOLDER} for the address the reports should go to.`],
    verify: [`dig +short TXT _smtp._tls.${d.domain}`],
  };
}

const withNote = (build: Generator["build"]): Generator["build"] => (ctx) => {
  const draft = build(ctx);
  return draft ? { ...draft, steps: draft.steps ?? [`Add it where the DNS for this domain is managed. ${PROPAGATE}`] } : null;
};

export const DNS_GENERATORS: Generator[] = [
  { id: "spf", keys: ["spf_record", "spf_single_record", "spf_hardfail"], build: withNote(spfFix) },
  { id: "dmarc", keys: ["dmarc_record", "dmarc_quarantine_reject", "dmarc_full_coverage", "dmarc_aggregate_reporting"], build: withNote(dmarcFix) },
  { id: "caa", keys: ["caa_dns_record"], build: withNote(caaFix) },
  { id: "mta-sts", keys: ["mta_sts_policy"], build: mtaStsFix },
  { id: "tls-rpt", keys: ["tls_rpt_record", "tls_rpt_destination"], build: withNote(tlsRptFix) },
];
