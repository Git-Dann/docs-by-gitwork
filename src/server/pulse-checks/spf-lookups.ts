/**
 * Does the published SPF record actually work when a mail server follows it?
 *
 * A receiver may make ten DNS lookups for one record, counting every include inside an include
 * (RFC 7208 §4.6.4). Past ten it stops with a permanent error, and everything listed after that
 * point is no longer an approved sender. The record looks fine to whoever wrote it, because each
 * include is one line there and three or four lookups in practice.
 *
 * Two more things end the check early: an include that leads to a name with no SPF record
 * (§5.2, a permanent error), and a record that includes itself.
 *
 * Read strictly in order, as a receiver reads it: nothing after `all` is evaluated, and
 * `redirect=` counts only when there is no `all`.
 */
import { isSpf, lookupTerms } from "@/lib/pulse-fix-kit/dns";
import type { PulseCheckStatus } from "@/types/pulse";
import { registrableDomain } from "@/server/pulse-lite/registrable-domain";
import { resolveDnsRecord } from "./_types";

export const SPF_LOOKUP_LIMIT = 10;
/** Lookups that come back empty. Receivers are told to allow two (§4.6.4). */
const EMPTY_LIMIT = 2;
/** DNS questions Pulse asks for one record. A real record needs far fewer. */
const MAX_QUESTIONS = 60;
const MAX_DEPTH = 12;

export type DnsAsk = typeof resolveDnsRecord;

/** A TXT answer as one value: the quotes and the joins between its strings taken out. */
export function txtValue(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
  return parts.length > 0 ? parts.join("") : data.trim();
}

export interface SpfTermCost {
  /** The term as published, on the scanned name's own record. */
  term: string;
  cost: number;
  /** Lookups used once this term has been read. */
  total: number;
}
export interface SpfDeadEnd {
  name: string;
  /** The include this was found inside, when it is not in the domain's own record. */
  inside: string | null;
  why: "no such name" | "no SPF record" | "several SPF records" | "includes itself";
  /** The whole registered name does not exist, so anybody could register it. */
  unregistered: string | null;
  /** Something that could approve a sender comes after it, and is never reached. */
  sendersAfter: boolean;
}
export interface SpfCount {
  lookups: number;
  /** False when something could not be followed: `lookups` is then the least it can be. */
  complete: boolean;
  terms: SpfTermCost[];
  deadEnds: SpfDeadEnd[];
  empty: number;
  /** A DNS question that got no answer, named. */
  failed: string | null;
}

/** Terms a receiver reads, in order: up to `all`, then `redirect=` if there was no `all`. */
function readable(record: string): string[] {
  const all = record.trim().split(/\s+/).slice(1, 80);
  const end = all.findIndex((t) => /^[+?~-]?all$/i.test(t));
  const mechanisms = (end >= 0 ? all.slice(0, end) : all).filter((t) => !/^[a-z][\w.-]*=/i.test(t));
  const redirect = end >= 0 ? [] : all.filter((t) => /^redirect=/i.test(t)).slice(0, 1);
  return [...mechanisms, ...redirect];
}

export async function countSpf(domain: string, record: string, ask: DnsAsk = resolveDnsRecord): Promise<SpfCount> {
  const known = new Map<string, ReturnType<DnsAsk>>();
  let questions = 0;
  const out: SpfCount = { lookups: 0, complete: true, terms: [], deadEnds: [], empty: 0, failed: null };
  const look = async (name: string, type: string): ReturnType<DnsAsk> => {
    const key = `${type} ${name}`;
    if (!known.has(key)) {
      if (++questions > MAX_QUESTIONS) return { ok: false, reason: "too many lookups to follow" };
      known.set(key, ask(name, type));
    }
    return known.get(key)!;
  };
  const target = (term: string) => /^(?:[+?~-]?include:|redirect=)(\S{1,253})$/i.exec(term)?.[1]?.replace(/\.$/, "").toLowerCase() ?? null;

  const walk = async (at: string, text: string, path: string[], inside: string | null): Promise<number> => {
    const terms = readable(text);
    // Ask for every include at once; they are read in order below.
    await Promise.all(terms.map((t) => { const n = target(t); return n && !n.includes("%") && path.length < MAX_DEPTH ? look(n, "TXT") : null; }));
    let used = 0;
    for (const [i, term] of terms.entries()) {
      let cost = 0;
      const name = target(term);
      const sendersAfter = terms.slice(i + 1).length > 0;
      const top = path.length === 1;
      const dead = (why: SpfDeadEnd["why"], unregistered: string | null = null) => {
        if (out.deadEnds.length < 10) out.deadEnds.push({ name: name!, inside, why, unregistered, sendersAfter: sendersAfter || !top });
      };
      if (name) {
        cost = 1;
        if (name.includes("%")) {
          // Depends on who is sending; it is one lookup, plus whatever the answer adds.
          out.complete = false;
        } else if (path.includes(name)) {
          dead("includes itself");
        } else if (path.length >= MAX_DEPTH) {
          out.complete = false;
        } else {
          const answer = await look(name, "TXT");
          if (!answer.ok) {
            out.complete = false;
            out.failed ??= name;
          } else {
            const spf = answer.records.map(txtValue).filter(isSpf);
            if (spf.length === 1) cost += await walk(name, spf[0], [...path, name], inside ?? name);
            else if (spf.length > 1) dead("several SPF records");
            else {
              out.empty += answer.records.length === 0 ? 1 : 0;
              const registered = answer.status === 3 ? registrableDomain(name) : null;
              const zone = registered ? await look(registered, "NS") : null;
              dead(answer.status === 3 ? "no such name" : "no SPF record", zone?.ok && zone.status === 3 ? registered : null);
            }
          }
        }
      } else if (lookupTerms(`v=spf1 ${term}`).length > 0) {
        cost = 1;
        const m = /^[+?~-]?(a|mx)(?::([^\s/%]{1,253}))?(?:\/|$)/i.exec(term);
        if (m) {
          const host = (m[2] ?? at).toLowerCase();
          const asked = await Promise.all((m[1].toLowerCase() === "mx" ? ["MX"] : ["A", "AAAA"]).map((type) => look(host, type)));
          if (asked.every((x) => x.ok && x.records.length === 0)) out.empty += 1;
        }
      }
      used += cost;
      if (top && cost > 0) out.terms.push({ term, cost, total: used });
    }
    return used;
  };

  out.lookups = await walk(domain.toLowerCase(), record, [domain.toLowerCase()], null);
  return out;
}

// ── In words ────────────────────────────────────────────────────────────────

/** Who an include belongs to, so the owner can say whether they still use it. */
const SENDERS: [RegExp, string][] = [
  [/(?:^|\.)(?:_spf|_netblocks\d?|aspmx)\.google(?:mail)?\.com$/, "Google Workspace"], [/(?:^|\.)outlook\.com$/, "Microsoft 365"], [/(?:^|\.)sendgrid\.net$/, "SendGrid"],
  [/(?:^|\.)mailgun\.org$/, "Mailgun"], [/(?:^|\.)amazonses\.com$/, "Amazon SES"], [/(?:^|\.)(?:mcsv\.net|mandrillapp\.com)$/, "Mailchimp"], [/(?:^|\.)salesforce\.com$/, "Salesforce"],
  [/(?:^|\.)zendesk\.com$/, "Zendesk"], [/(?:^|\.)hubspotemail\.net$/, "HubSpot"], [/(?:^|\.)mtasv\.net$/, "Postmark"], [/(?:^|\.)helpscoutemail\.com$/, "Help Scout"], [/(?:^|\.)freshdesk\.com$/, "Freshdesk"],
  [/(?:^|\.)zoho(?:mail)?\.(?:com|eu)$/, "Zoho"], [/(?:^|\.)shopify\.com$/, "Shopify"], [/(?:^|\.)xero\.com$/, "Xero"], [/(?:^|\.)(?:brevo|sendinblue)\.com$/, "Brevo"], [/(?:^|\.)klaviyo(?:mail)?\.com$/, "Klaviyo"],
  [/(?:^|\.)mimecast\.(?:com|org)$/, "Mimecast"], [/(?:^|\.)pphosted\.com$/, "Proofpoint"], [/(?:^|\.)mktomail\.com$/, "Marketo"], [/(?:^|\.)messagingengine\.com$/, "Fastmail"], [/(?:^|\.)protonmail\.ch$/, "Proton Mail"],
  [/(?:^|\.)atlassian\.net$/, "Atlassian"], [/(?:^|\.)sparkpostmail\.com$/, "SparkPost"], [/(?:^|\.)createsend\.com$/, "Campaign Monitor"], [/(?:^|\.)stspg-customer\.com$/, "Statuspage"], [/(?:^|\.)resend\.com$/, "Resend"],
];
const sayTerm = (term: string) => {
  const name = /^(?:[+?~-]?include:|redirect=)(\S+)$/i.exec(term)?.[1]?.toLowerCase().replace(/\.$/, "") ?? null;
  const who = name ? SENDERS.find(([re]) => re.test(name))?.[1] : null;
  return who ? `${who} (${term.slice(0, 80)})` : term.slice(0, 90);
};
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export interface SpfVerdict { status: PulseCheckStatus; detail: string; evidence?: string }

export function spfVerdict(hostname: string, record: string, count: SpfCount): SpfVerdict {
  const costs = [...count.terms].sort((a, b) => b.cost - a.cost);
  const breakdown = costs.slice(0, 6).map((t) => `${sayTerm(t.term)} costs ${t.cost}`).join(", ");
  const atLeast = count.complete ? "" : "at least ";
  const deadSay = (d: SpfDeadEnd) => {
    const where = d.inside && d.inside !== d.name ? `, which ${d.inside} includes,` : "";
    if (d.why === "includes itself") return `${d.name}${where} includes itself`;
    if (d.why === "several SPF records") return `${d.name}${where} has more than one SPF record`;
    if (d.unregistered) return `${d.name}${where} does not exist, and nobody seems to hold ${d.unregistered}, so a stranger could register it and be allowed to send as you`;
    return `${d.name}${where} ${d.why === "no such name" ? "does not exist" : "has no SPF record"}`;
  };
  const dead = count.deadEnds.slice(0, 3).map(deadSay).join("; ");
  const evidence = `${record.slice(0, 500)} · ${atLeast}${count.lookups} of ${SPF_LOOKUP_LIMIT} lookups`;

  if (count.lookups > SPF_LOOKUP_LIMIT) {
    const lost = count.terms.filter((t) => t.total > SPF_LOOKUP_LIMIT).map((t) => sayTerm(t.term));
    return {
      status: "FAIL", evidence,
      detail: `The SPF record at ${hostname} needs ${atLeast}${count.lookups} DNS lookups and mail servers stop at ${SPF_LOOKUP_LIMIT}. Past that point the check fails, so mail from ${lost.slice(0, 3).join(", ")}${lost.length > 3 ? ` and ${lost.length - 3} more` : ""} may go to spam or be refused. ${breakdown}.${dead ? ` Also, ${dead}.` : ""} Remove senders you no longer use, starting with the most expensive.`,
    };
  }
  if (count.deadEnds.length > 0) {
    const cuts = count.deadEnds.some((d) => d.sendersAfter);
    const risky = count.deadEnds.some((d) => d.unregistered);
    return {
      status: cuts || risky ? "FAIL" : "WARN", evidence,
      detail: `The SPF record at ${hostname} points at something that is not there: ${dead}. Mail servers stop with an error when they reach it${cuts ? ", so any sender listed after it is not recognised" : "; it is the last entry, so the senders before it still work"}. Remove it, or correct the name.`,
    };
  }
  if (count.failed) {
    return { status: "INCONCLUSIVE", evidence, detail: `An SPF record is published at ${hostname}, but ${count.failed} could not be looked up just now, so Pulse cannot say whether it stays within the ${SPF_LOOKUP_LIMIT} lookups mail servers allow. It needs at least ${count.lookups}.` };
  }
  if (count.empty > EMPTY_LIMIT) {
    return { status: "WARN", evidence, detail: `The SPF record at ${hostname} includes ${plural(count.empty, "entry").replace("entrys", "entries")} that DNS has nothing for. Mail servers are told to give up after ${EMPTY_LIMIT}, so some will ignore the record. Remove the entries that no longer lead anywhere.` };
  }
  return {
    status: "PASS", evidence,
    detail: `SPF record published at ${hostname} — the mail servers allowed to send as this domain are declared. It needs ${atLeast}${count.lookups} of the ${SPF_LOOKUP_LIMIT} DNS lookups mail servers allow${breakdown ? ` (${breakdown})` : ""}.${count.lookups >= SPF_LOOKUP_LIMIT - 1 ? " It has no room for another sender." : ""}`,
  };
}

export async function spfLookupVerdict(hostname: string, record: string, ask: DnsAsk = resolveDnsRecord): Promise<SpfVerdict> {
  return spfVerdict(hostname, record, await countSpf(hostname, record, ask));
}
