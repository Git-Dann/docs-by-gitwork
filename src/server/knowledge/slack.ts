/**
 * Slack in the knowledge layer (§373): each client's internal channel, one source per channel-day
 * (`<channelId>:<YYYY-MM-DD>`, UTC), with thread replies under the message they answer. Read with
 * the workspace's own bot token, under the rule in slack-rules.ts (the same channel `read_slack`
 * reads, never a shared, DM or unlinked one).
 *
 * Incremental and bounded: a cursor per channel (a system marker: everything before it is indexed),
 * 90 days on the first run, the last two days re-read every run so late thread replies are caught,
 * at most SLACK_CALLS_PER_RUN history and thread calls per workspace a run (channels read longest
 * ago go first), and a day whose messages, edits and replies look the same as last time isn't
 * rebuilt or its threads fetched again. Slack's "ratelimited" stops this workspace's Slack for the
 * run; the cursor resumes it next time.
 *
 * Unlinking a channel from its client (or linking another) removes its passages on the next run,
 * without asking Slack anything.
 */

import { prisma } from "@/lib/prisma";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import { getSlackBotToken, conversationHistory, conversationReplies, conversationsInfo, usersInfo, type RawSlackMessage, type SlackResponse } from "@/server/slack/client";
import type { KnowledgeSource } from "@/server/knowledge/sources";
import { applySources, indexedFacts, indexedOwners, removeOwned, removeType } from "@/server/knowledge/store";
import {
  channelRefusal,
  channelsToIndex,
  daySignature,
  daysOf,
  readFrom,
  readWindows,
  slackDayText,
  slackDayTitle,
  slackSourceId,
  slackUserIds,
  tsDate,
  utcDay,
  type RawMessage,
} from "@/server/knowledge/slack-rules";

/** History and thread calls per workspace per run: one run stays short and well inside Slack's limits. */
export const SLACK_CALLS_PER_RUN = 40;
/** Pages of 200 read for one busy day; past that, its oldest messages are left out. */
const PAGES_PER_DAY = 5;
/** Threads expanded per day. */
const THREADS_PER_DAY = 25;
/** Names looked up per run (users.info is a cheaper tier, but not free). */
const NAMES_PER_RUN = 150;
const INFO_TTL_MS = 60 * 60_000;
const NAME_TTL_MS = 6 * 60 * 60_000;
const DAY_MS = 86_400_000;

const cursorName = (workspaceId: string, channelId: string) => `knowledge-slack:${workspaceId}:${channelId}`;

/** What Slack said about a channel, for an hour: the share check costs a call otherwise. */
const INFO_CACHE = new Map<string, { at: number; ok: boolean; error?: string; name: string | null; refusal: string | null }>();
const NAME_CACHE = new Map<string, { at: number; name: string | null }>();

export interface SlackIndexReport {
  channels: number;
  read: number;
  indexed: number;
  removed: number;
  calls: number;
  limited: boolean;
}

export { Budget as AtlasSlackBudget, readRange as atlasReadRange, namesFor as atlasNamesFor };
class Budget {
  calls = 0;
  limited = false;
  names = 0;
  constructor(readonly max: number) {}
  get spent() {
    return this.limited || this.calls >= this.max;
  }
  /** One Slack call; null when the budget is spent or Slack refused for rate. */
  async run<T>(fn: () => Promise<SlackResponse<T>>): Promise<SlackResponse<T> | null> {
    if (this.spent) return null;
    this.calls += 1;
    const res: SlackResponse<T> = await fn().catch(() => ({ ok: false, error: "network", data: {} as T }));
    if (!res.ok && res.error === "ratelimited") {
      this.limited = true;
      return null;
    }
    return res;
  }
}

async function channelInfo(token: string, workspaceId: string, channelId: string, budget: Budget) {
  const key = `${workspaceId}:${channelId}`;
  const hit = INFO_CACHE.get(key);
  if (hit && Date.now() - hit.at < INFO_TTL_MS) return hit;
  const res = await budget.run(() => conversationsInfo(token, channelId));
  if (!res) return null;
  const c = res.data.channel;
  const entry = { at: Date.now(), ok: res.ok, error: res.error, name: c?.name ?? null, refusal: res.ok && c ? channelRefusal(c) : null };
  INFO_CACHE.set(key, entry);
  return entry;
}

async function namesFor(token: string, workspaceId: string, ids: string[], budget: Budget): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const missing: string[] = [];
  for (const id of ids) {
    const hit = NAME_CACHE.get(`${workspaceId}:${id}`);
    if (hit && Date.now() - hit.at < NAME_TTL_MS) {
      if (hit.name) names.set(id, hit.name);
    } else missing.push(id);
  }
  const room = Math.max(0, NAMES_PER_RUN - budget.names);
  const ask = missing.slice(0, room);
  budget.names += ask.length;
  for (let i = 0; i < ask.length; i += 10) {
    await Promise.all(
      ask.slice(i, i + 10).map(async (id) => {
        const u = await usersInfo(token, id).catch(() => null);
        const user = u?.ok ? u.data.user : null;
        const name = user?.profile?.real_name?.trim() || user?.real_name?.trim() || user?.profile?.display_name?.trim() || user?.name?.trim() || null;
        NAME_CACHE.set(`${workspaceId}:${id}`, { at: Date.now(), name });
        if (name) names.set(id, name);
      }),
    );
  }
  return names;
}

/** Every message in [oldest, latest), newest first from Slack, up to `pages` pages. */
async function readRange(token: string, channel: string, oldest: Date, latest: Date, pages: number, budget: Budget) {
  const messages: RawSlackMessage[] = [];
  let cursor: string | undefined;
  let complete = false;
  for (let p = 0; p < pages; p++) {
    const res = await budget.run(() =>
      conversationHistory(token, { channel, oldest: String(oldest.getTime() / 1000), latest: String(latest.getTime() / 1000), limit: 200, cursor }),
    );
    if (!res) return null;
    if (!res.ok) return { error: res.error ?? "slack_error" } as const;
    messages.push(...(res.data.messages ?? []));
    cursor = res.response_metadata?.next_cursor || undefined;
    if (!res.data.has_more || !cursor) {
      complete = true;
      break;
    }
  }
  return { messages, complete } as const;
}

/** Index every linked client channel of one workspace, within the run's budget. */
export async function indexSlack(workspaceId: string, now: Date = new Date()): Promise<SlackIndexReport> {
  const report: SlackIndexReport = { channels: 0, read: 0, indexed: 0, removed: 0, calls: 0, limited: false };
  const [ws, clients] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { slackBotToken: true, slackBotTokenEncrypted: true, slackBotUserId: true } }),
    prisma.workspaceClient.findMany({
      where: { workspaceId },
      select: { id: true, status: true, slackInternalChannelId: true, slackChannelId: true, slackExternalChannelId: true },
    }),
  ]);
  const token = getSlackBotToken(ws);
  // Slack disconnected: nothing it held stays searchable.
  if (!token) {
    report.removed += await removeType(workspaceId, "slack");
    return report;
  }

  const pairs = channelsToIndex(
    clients.map((c) => ({ clientId: c.id, internalChannelId: c.slackInternalChannelId, legacyChannelId: c.slackChannelId, externalChannelId: c.slackExternalChannelId })),
  );
  // A channel unlinked from its client, or now linked to another: its passages go. No Slack call.
  const linked = new Set(pairs.map((p) => `${p.clientId}:${p.channelId}`));
  for (const owner of await indexedOwners(workspaceId, "slack", "channelId")) {
    if (!linked.has(`${owner.clientId}:${owner.fact ?? ""}`)) report.removed += (await removeOwned(workspaceId, "slack", owner.clientId, "channelId", owner.fact)) > 0 ? 1 : 0;
  }

  // Archived clients keep what's indexed, but aren't read again.
  const archived = new Set(clients.filter((c) => c.status === "ARCHIVED").map((c) => c.id));
  const live = pairs.filter((p) => !archived.has(p.clientId));
  const markers = await readSystemMarkers(live.map((p) => cursorName(workspaceId, p.channelId)));
  // The channel read longest ago goes first, so every channel gets its turn.
  live.sort((a, b) => (markers[cursorName(workspaceId, a.channelId)]?.getTime() ?? 0) - (markers[cursorName(workspaceId, b.channelId)]?.getTime() ?? 0));

  const budget = new Budget(SLACK_CALLS_PER_RUN);
  for (const pair of live) {
    if (budget.spent) break;
    const info = await channelInfo(token, workspaceId, pair.channelId, budget);
    if (!info) break;
    if (!info.ok) continue; // not_in_channel, channel_not_found: nothing to read, nothing removed
    if (info.refusal) {
      report.removed += (await removeOwned(workspaceId, "slack", pair.clientId, "channelId", pair.channelId)) > 0 ? 1 : 0;
      continue;
    }
    report.channels += 1;
    const r = await indexChannel({ workspaceId, token, botUserId: ws?.slackBotUserId ?? null, pair, channelName: info.name, cursor: markers[cursorName(workspaceId, pair.channelId)] ?? null, now, budget });
    report.read += r.read;
    report.indexed += r.indexed;
    report.removed += r.removed;
  }
  report.calls = budget.calls;
  report.limited = budget.limited;
  return report;
}

async function indexChannel(o: {
  workspaceId: string;
  token: string;
  botUserId: string | null;
  pair: { clientId: string; channelId: string };
  channelName: string | null;
  cursor: Date | null;
  now: Date;
  budget: Budget;
}): Promise<{ read: number; indexed: number; removed: number }> {
  const out = { read: 0, indexed: 0, removed: 0 };
  const { workspaceId, token, pair, now, budget } = o;
  const sigs = await indexedFacts(workspaceId, "slack", pair.clientId, "sig");

  for (const window of readWindows(readFrom(o.cursor, now), now)) {
    const whole = await readRange(token, pair.channelId, window.oldest, window.latest, 1, budget);
    if (!whole || "error" in whole) return out;
    const byDay = new Map<string, RawSlackMessage[]>();
    if (whole.complete) for (const m of whole.messages) byDay.set(utcDay(tsDate(m.ts)), [...(byDay.get(utcDay(tsDate(m.ts))) ?? []), m]);

    for (const day of daysOf(window)) {
      const dayStart = new Date(`${day}T00:00:00Z`);
      const dayEnd = new Date(Math.min(dayStart.getTime() + DAY_MS, now.getTime()));
      let messages = byDay.get(day) ?? [];
      if (!whole.complete) {
        // A busy week: this day on its own.
        const read = await readRange(token, pair.channelId, dayStart, dayEnd, PAGES_PER_DAY, budget);
        if (!read || "error" in read) return out;
        messages = read.messages;
      }
      const sourceId = slackSourceId(pair.channelId, day);
      const sig = daySignature(messages as RawMessage[]);
      const unchanged = sigs.has(sourceId) ? sigs.get(sourceId) === sig : !messages.length;
      if (!unchanged) {
        const replies = new Map<string, RawSlackMessage[]>();
        for (const m of messages.filter((x) => (x.reply_count ?? 0) > 0).slice(0, THREADS_PER_DAY)) {
          const res = await budget.run(() => conversationReplies(token, { channel: pair.channelId, ts: m.ts, limit: 200 }));
          if (!res) return out; // out of calls: this day is read again next run
          if (res.ok) replies.set(m.ts, res.data.messages ?? []);
        }
        const all = [...messages, ...[...replies.values()].flat()] as RawMessage[];
        const names = await namesFor(token, workspaceId, slackUserIds(all), budget);
        const text = slackDayText(messages as RawMessage[], replies as Map<string, RawMessage[]>, names, o.botUserId);
        const source: KnowledgeSource = {
          sourceId,
          clientId: pair.clientId,
          title: slackDayTitle(o.channelName, day),
          sourceDate: dayStart,
          updatedAt: now,
          text,
          meta: { channelId: pair.channelId, channel: o.channelName, day, sig },
        };
        out.read += 1;
        const r = await applySources(workspaceId, "slack", [source]);
        out.indexed += r.indexed;
        out.removed += r.removed;
      }
      await markSystem(cursorName(workspaceId, pair.channelId), dayEnd);
    }
  }
  return out;
}
