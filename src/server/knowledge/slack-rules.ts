/**
 * Slack in the knowledge layer (§373): the pure rules. Which channel of a client may be indexed,
 * which messages count, and how one channel-day becomes a dated, readable source. The reader that
 * calls Slack is src/server/knowledge/slack.ts.
 *
 * THE RULE, the same as Dispatch's `read_slack`: a client's INTERNAL channel
 * (`slackInternalChannelId ?? slackChannelId`), read with the workspace's own bot token, and
 * nothing else. Never the shared (Slack Connect) channel with the client, never a DM or group DM,
 * never a channel no client is linked to. `read_slack` shows that channel, private or not, to
 * anyone who can open the client, so its passages carry no extra flag: search already bounds
 * every query by the clients the asker can see.
 */

import { formatSlackText } from "@/server/slack-channel-updates";

/** How far back the first run reads a channel. */
export const SLACK_BACKFILL_DAYS = 90;
/** Days re-read before the cursor every run, so a thread answered a day or two later is picked up. */
export const SLACK_LOOKBACK_DAYS = 2;
/** One history call covers this many days; a busier stretch is read a day at a time. */
export const SLACK_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;

export interface SlackLink {
  clientId: string;
  internalChannelId: string | null;
  legacyChannelId: string | null;
  externalChannelId: string | null;
}

/** The channel of a client that may be indexed, or null: exactly `read_slack`'s channel, never the shared one. */
export function indexableChannel(link: SlackLink): string | null {
  const channel = (link.internalChannelId ?? link.legacyChannelId ?? "").trim();
  if (!channel) return null;
  // A DM ("D…") is never a client's channel, whatever was saved.
  if (/^D/.test(channel)) return null;
  // Saved as both the internal and the shared channel: it's the shared one, so no.
  if (link.externalChannelId && link.externalChannelId.trim() === channel) return null;
  return channel;
}

export interface SlackChannelFacts {
  is_im?: boolean;
  is_mpim?: boolean;
  is_ext_shared?: boolean;
  is_pending_ext_shared?: boolean;
}

/**
 * What Slack says about the channel decides too: shared with another organisation (Slack Connect,
 * or an invitation to it pending), a DM or a group DM is never indexed. `is_shared` alone is an
 * internal multi-workspace share and is fine (the same rule Dispatch uses before posting).
 */
export function channelRefusal(info: SlackChannelFacts): string | null {
  if (info.is_im || info.is_mpim) return "a direct message";
  if (info.is_ext_shared || info.is_pending_ext_shared) return "shared with another organisation";
  return null;
}

/** Each channel is indexed for one client: the first by id, when two share a channel. */
export function channelsToIndex(links: SlackLink[]): Array<{ clientId: string; channelId: string }> {
  const seen = new Set<string>();
  const out: Array<{ clientId: string; channelId: string }> = [];
  for (const link of [...links].sort((a, b) => a.clientId.localeCompare(b.clientId))) {
    const channelId = indexableChannel(link);
    if (!channelId || seen.has(channelId)) continue;
    seen.add(channelId);
    out.push({ clientId: link.clientId, channelId });
  }
  return out;
}

export interface RawMessage {
  ts: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  text?: string;
  thread_ts?: string;
  reply_count?: number;
  latest_reply?: string;
  edited?: { ts?: string };
}

/** Subtypes that are a person saying something. Joins, leaves, topic changes and bots are noise. */
const PERSON_SUBTYPES = new Set(["thread_broadcast", "file_share", "me_message"]);

/** A message a person wrote: not a bot (Foundry's own posts included), not a join or leave, not empty. */
export function isPersonMessage(m: RawMessage, botUserId?: string | null): boolean {
  if (m.bot_id) return false;
  if (m.subtype && !PERSON_SUBTYPES.has(m.subtype)) return false;
  if (!m.user || (botUserId && m.user === botUserId)) return false;
  return Boolean((m.text ?? "").trim());
}

/** A Slack ts ("1734180000.000200") as a Date. */
export function tsDate(ts: string): Date {
  return new Date(Math.floor(Number(ts) * 1000));
}

/** The UTC day a time falls on, "2026-12-14". Days are UTC so they line up with the read windows. */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** A channel-day's stable source id. */
export function slackSourceId(channelId: string, day: string): string {
  return `${channelId}:${day}`;
}

/** Where this run starts reading: the cursor less the look-back, or the backfill on a first run. */
export function readFrom(cursor: Date | null, now: Date): Date {
  const floor = startOfUtcDay(new Date(now.getTime() - SLACK_BACKFILL_DAYS * DAY_MS));
  if (!cursor) return floor;
  const from = startOfUtcDay(new Date(cursor.getTime() - SLACK_LOOKBACK_DAYS * DAY_MS));
  return from < floor ? floor : from;
}

/** The read windows from `from` to `now`, oldest first, each ending at a UTC midnight (or now). */
export function readWindows(from: Date, now: Date, days = SLACK_WINDOW_DAYS): Array<{ oldest: Date; latest: Date }> {
  const out: Array<{ oldest: Date; latest: Date }> = [];
  for (let t = startOfUtcDay(from).getTime(); t < now.getTime(); t += days * DAY_MS) {
    out.push({ oldest: new Date(t), latest: new Date(Math.min(t + days * DAY_MS, now.getTime())) });
  }
  return out;
}

/** Every UTC day a window covers, oldest first. */
export function daysOf(window: { oldest: Date; latest: Date }): string[] {
  const out: string[] = [];
  for (let t = window.oldest.getTime(); t < window.latest.getTime(); t += DAY_MS) out.push(utcDay(new Date(t)));
  return out;
}

/**
 * What the day's messages looked like when read: their ids, edits and thread replies. Unchanged,
 * the day isn't rebuilt and its threads aren't fetched again.
 */
export function daySignature(messages: RawMessage[]): string {
  return messages
    .map((m) => `${m.ts}/${m.edited?.ts ?? ""}/${m.reply_count ?? 0}/${m.latest_reply ?? ""}/${(m.text ?? "").length}`)
    .sort()
    .join("|");
}

const hhmm = (d: Date) => d.toISOString().slice(11, 16);

/**
 * One channel-day as text: each message as "14:05 Dan Lindsay: …", oldest first, with its thread
 * replies under it. Names come from `names` (Slack user id → name); mentions are written as
 * @Name. Bot posts, joins and leaves are already gone. Null when nothing is left to index.
 */
export function slackDayText(
  messages: RawMessage[],
  replies: Map<string, RawMessage[]>,
  names: Map<string, string>,
  botUserId?: string | null,
): string | null {
  const who = (id?: string) => (id && names.get(id)) || "Someone";
  const line = (m: RawMessage, indent: string) => `${indent}${hhmm(tsDate(m.ts))} ${who(m.user)}: ${formatSlackText(m.text ?? "", names).trim()}`;
  const top = messages
    // A reply shown in the channel ("also send to channel") is read with its thread instead.
    .filter((m) => !(m.thread_ts && m.thread_ts !== m.ts))
    .sort((a, b) => Number(a.ts) - Number(b.ts));
  const lines: string[] = [];
  for (const m of top) {
    const thread = (replies.get(m.ts) ?? []).filter((x) => x.ts !== m.ts && isPersonMessage(x, botUserId)).sort((a, b) => Number(a.ts) - Number(b.ts));
    if (isPersonMessage(m, botUserId)) lines.push(line(m, ""));
    // An app's post (Foundry's own included) isn't indexed, but what people replied to it is.
    else if (thread.length) lines.push(`${hhmm(tsDate(m.ts))} In a thread on an app's post:`);
    else continue;
    for (const r of thread) lines.push(line(r, "  ↳ "));
  }
  return lines.length ? lines.join("\n") : null;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "#acme-team, Monday 14 December 2026": the title a channel-day is found and shown by. */
export function slackDayTitle(channelName: string | null, day: string): string {
  // Written out by hand: ICU versions disagree on a comma after the weekday.
  const d = new Date(`${day}T12:00:00Z`);
  const when = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return `${channelName ? (channelName.startsWith("#") ? channelName : `#${channelName}`) : "Slack"}, ${when}`;
}

/** Every Slack user a set of messages names: authors and @mentions. */
export function slackUserIds(messages: RawMessage[]): string[] {
  const ids = new Set<string>();
  for (const m of messages) {
    if (m.user) ids.add(m.user);
    for (const match of (m.text ?? "").matchAll(/<@([A-Z0-9]+)/g)) ids.add(match[1]);
  }
  return [...ids];
}
