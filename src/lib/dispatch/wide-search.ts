import { decodeEntities } from "@/lib/dispatch/web-page";
import { htmlToPlainText } from "@/lib/strip-tags";

/**
 * Searching across everything an admin's Dispatch can reach (§244): the matching rule for Slack
 * messages and Drive's query syntax. Pure, so both are tested.
 */

/** Every word of the query appears in the text (any order, any case); short words are skipped. */
export function matchesQuery(text: string, query: string): boolean {
  const t = text.toLowerCase();
  const words = query.toLowerCase().split(/[^a-z0-9£$€%.@'-]+/).filter((w) => w.length > 1);
  return words.length > 0 && words.every((w) => t.includes(w));
}

/** A link to one Slack message: https://slack.com/archives/C123/p1700000000123456. */
export function slackMessageLink(channelId: string, ts: string): string {
  return `https://slack.com/archives/${channelId}/p${ts.replace(".", "")}`;
}

/** Drive's full-text query for some words, with quotes and backslashes escaped. */
export function driveFullTextQuery(query: string): string {
  const safe = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'").trim().slice(0, 200);
  return `fullText contains '${safe}' and trashed = false`;
}

/** "#Client-Wedge-Internal", "client-wedge-internal" or a channel id, as Slack names it. */
export function cleanChannelName(input: string): string {
  return input.trim().replace(/^#/, "").toLowerCase();
}

// ─── Gmail (§245) ────────────────────────────────────────────────────────────

/**
 * A Gmail search Dispatch may run: Gmail's own syntax (from:, subject:, newer_than:, quotes), with
 * anything else stripped rather than refused, capped at 200 characters. Empty → the last 30 days.
 */
export function gmailQuery(q: string): string {
  const cleaned = q.replace(/[^\w\s:@.\-"()'£$€%/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return cleaned || "newer_than:30d";
}

export interface GmailPart {
  mimeType?: string | null;
  filename?: string | null;
  body?: { data?: string | null } | null;
  parts?: GmailPart[] | null;
}

function b64url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

/**
 * HTML mail to readable text: drop style/script, keep line breaks, decode the entities. Tags come out
 * with `htmlToPlainText` (repeated, so a split tag can't survive) and entities are decoded in ONE pass by
 * `decodeEntities` (§435): decoding `&amp;` first and then `&lt;` turned `&amp;lt;` into `<`.
 */
export function htmlToText(html: string): string {
  // htmlToPlainText drops style and script blocks until none are left, then every tag (§435).
  const text = htmlToPlainText(
    html
      .replace(/<head\b[\s\S]*?<\/head\s*>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n"),
    "",
  );
  return decodeEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The readable body of a Gmail message: its text/plain part, else its HTML as text. Attachments are named, not read. */
export function gmailBody(payload: GmailPart | null | undefined): { text: string; attachments: string[] } {
  let plain = "";
  let html = "";
  const attachments: string[] = [];
  const walk = (p: GmailPart | null | undefined) => {
    if (!p) return;
    if (p.filename) attachments.push(p.filename);
    else if (p.mimeType === "text/plain" && p.body?.data && !plain) plain = b64url(p.body.data);
    else if (p.mimeType === "text/html" && p.body?.data && !html) html = b64url(p.body.data);
    for (const c of p.parts ?? []) walk(c);
  };
  walk(payload);
  return { text: (plain || htmlToText(html)).trim(), attachments };
}

/** Quoted replies ("On Tue, … wrote:" and the "> " lines under it) cut off, so a thread isn't read twice. */
export function withoutQuotedReply(text: string): string {
  const cut = text.search(/\n(On .{5,200} wrote:|-{2,}\s*Original Message\s*-{2,}|From: .+\nSent: )/i);
  const body = cut > 0 ? text.slice(0, cut) : text;
  return body.split("\n").filter((l) => !l.startsWith(">")).join("\n").trim();
}
