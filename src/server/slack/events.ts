/**
 * Slack Events API handler — the inbound half of Dispatch.
 *
 * Until now Foundry could POST to Slack (standups, roll-ups, digests) and react to button
 * clicks, but it could not be *spoken to*. This is that missing half: an `app_mention` in a
 * channel, or a plain message in a DM with the bot, becomes a question for Dispatch; so does a
 * thread reply to Foundry that didn't @mention it (§172, `isUnmentionedReply`).
 *
 * Dispatch answers AS THE PERSON ASKING (dispatch/access.ts): their Slack account is matched to
 * their Foundry account and only their access applies. Someone with no Foundry account gets no
 * answer, and an answer about a client is only posted where that client's own team reads it;
 * elsewhere it goes to the asker by DM.
 *
 * Four guards, in order, before anything expensive or disclosing happens:
 *   1. Loop guard — never answer ourselves or any other bot. An agent that replies to its own
 *      message in a channel it is a member of is an infinite loop with a billing account.
 *   2. Dedupe — Slack re-delivers an event up to 3× if the ack is slow. `DispatchExchange.
 *      slackEventId` is unique, so the second delivery loses the insert race and stops. It is
 *      created BEFORE the answer is composed precisely so a slow answer can't cause a double
 *      post. If a previous attempt died before inserting, the retry legitimately proceeds.
 *   3. External-channel gate — Slack Connect channels contain the client. Checked against the
 *      live `conversations.info`, not a cached flag, because a channel can be shared later.
 *   4. Rate limit / subject resolution — inside `answerQuestion`.
 *
 * Dispatch always replies IN THREAD. The product is about removing Slack noise; a bot that
 * answers into the channel body adds some.
 */

import { prisma } from "@/lib/prisma";
import { answerQuestion } from "@/server/dispatch/respond";
import { deliveryFor } from "@/server/dispatch/access";
import { mentionedSlackUserIds, stripBotMention } from "@/server/dispatch/resolve";
import { buildDispatchAnswer, buildDispatchNotice } from "./blocks";
import { conversationsInfo, openDirectMessage, postMessage } from "./client";
import { askerProblemMessage, resolveSlackAskerDetailed } from "./asker";
import { workspaceRefusal } from "@/server/workspaces/gate";

// ─── Envelope types ─────────────────────────────────────────────────────────

export interface SlackEventEnvelope {
  type?: string;
  /** Present on the one-off `url_verification` handshake. */
  challenge?: string;
  team_id?: string;
  /** Slack's per-delivery id — the dedupe key. */
  event_id?: string;
  event?: SlackInnerEvent;
}

export interface SlackInnerEvent {
  type?: string;
  subtype?: string;
  user?: string;
  bot_id?: string;
  /** Set on messages posted by an app; another signal for the loop guard. */
  app_id?: string;
  text?: string;
  /** Attached files. Dispatch can't open these from Slack, so it's told they were there. */
  files?: unknown[];
  ts?: string;
  thread_ts?: string;
  channel?: string;
  channel_type?: string;
}

export function parseEventBody(raw: string): SlackEventEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as SlackEventEnvelope;
  } catch {
    return null;
  }
}

/**
 * Something a person said. Edits, deletions, joins and topic changes carry a subtype and none are
 * questions, but a message with a file attached, or a thread reply also sent to the channel, does too.
 */
function isSpokenMessage(event: SlackInnerEvent): boolean {
  return !event.subtype || event.subtype === "file_share" || event.subtype === "thread_broadcast";
}

/** Which events are a question for Dispatch: an @mention anywhere, or any DM to the bot. */
export function isQuestionEvent(event: SlackInnerEvent | undefined): boolean {
  if (!event) return false;
  if (!isSpokenMessage(event)) return false;
  if (event.type === "app_mention") return true;
  return event.type === "message" && event.channel_type === "im";
}

/** True for anything authored by a bot (including us). Never answer these. */
export function isBotAuthored(event: SlackInnerEvent | undefined, botUserId: string | null): boolean {
  if (!event) return true;
  if (event.bot_id) return true;
  if (!event.user) return true;
  return botUserId !== null && event.user === botUserId;
}

// ─── Handler ────────────────────────────────────────────────────────────────

export interface HandleEventArgs {
  envelope: SlackEventEnvelope;
  workspaceId: string;
  botToken: string | null;
  botUserId: string | null;
}

/**
 * A plain message (no @mention) in a channel thread where Foundry has already answered, replying
 * straight to Foundry's last message (§172). Needs the app subscribed to `message.channels` and
 * `message.groups`; every thread reply in a channel Foundry is in then arrives here, so the cheap
 * checks (shape, then one indexed lookup) come before anything reads Slack.
 */
async function isUnmentionedReply(
  event: SlackInnerEvent | undefined,
  workspaceId: string,
  botToken: string | null,
  botUserId: string | null,
): Promise<boolean> {
  if (!event || event.type !== "message" || !isSpokenMessage(event) || !botToken || !botUserId) return false;
  if (event.channel_type !== "channel" && event.channel_type !== "group") return false;
  if (!event.channel || !event.ts || !event.thread_ts || event.thread_ts === event.ts) return false;
  if (isBotAuthored(event, botUserId)) return false;
  const mentionsFoundry = (event.text ?? "").includes(`<@${botUserId}>`);
  if (mentionsFoundry) return false;
  const answered = await prisma.dispatchExchange.findFirst({
    where: { workspaceId, channelId: event.channel, threadTs: event.thread_ts },
    select: { id: true },
  });
  if (!answered) return false;
  const { readSlackMessages } = await import("./thread-context");
  const { isReplyToFoundry } = await import("@/lib/dispatch/slack-thread");
  const messages = await readSlackMessages(botToken, { channel: event.channel, threadTs: event.thread_ts, currentTs: event.ts });
  const before = messages.filter((m) => Number(m.ts) < Number(event.ts)).sort((a, b) => Number(a.ts) - Number(b.ts));
  return isReplyToFoundry({
    inThread: true,
    mentionsFoundry,
    foundryAnsweredHere: true,
    previous: before[before.length - 1] ?? null,
    botUserId,
  });
}

export async function handleSlackEvent(args: HandleEventArgs): Promise<void> {
  const { envelope, workspaceId, botToken, botUserId } = args;
  const event = envelope.event;

  if (isBotAuthored(event, botUserId)) return;
  if (!isQuestionEvent(event) && !(await isUnmentionedReply(event, workspaceId, botToken, botUserId))) return;
  if (!event?.channel || !event.ts) return;
  const eventId = envelope.event_id;
  if (!eventId) return;
  if (!botToken) {
    console.warn("[dispatch] no Slack bot token configured — cannot reply");
    return;
  }

  let question = stripBotMention(event.text ?? "", botUserId);

  // Answer under the question: an existing thread if there is one, else start one on it.
  const threadTs = event.thread_ts ?? event.ts;
  // In a DM, reply where they wrote (top level unless they used a thread), so it reads as a
  // conversation rather than a thread under every message. In a channel, always in a thread.
  const replyThreadTs = event.channel_type === "im" && !event.thread_ts ? undefined : threadTs;
  const startedAt = Date.now();

  // ── Dedupe: the unique index is the guard, not a prior read ──
  let exchangeId: string;
  try {
    const row = await prisma.dispatchExchange.create({
      data: {
        workspaceId,
        slackEventId: eventId,
        channelId: event.channel,
        threadTs,
        askerSlackId: event.user ?? null,
        question,
        status: "pending",
      },
      select: { id: true },
    });
    exchangeId = row.id;
  } catch {
    // Unique violation → Slack re-delivered an event already in flight or done. Drop it.
    return;
  }

  try {
    // The workspace gate (§368): a suspended business, or one read-only for billing, gets one
    // plain line saying so, never an answer (an answer costs AI money and may write).
    const refusal = await workspaceRefusal(workspaceId, "write");
    if (refusal) {
      const notice = buildDispatchNotice(refusal);
      await postMessage(botToken, { channel: event.channel, ...(replyThreadTs ? { thread_ts: replyThreadTs } : {}), text: notice.text, blocks: notice.blocks });
      await prisma.dispatchExchange.update({
        where: { id: exchangeId },
        data: { status: "error", error: "workspace:refused", latencyMs: Date.now() - startedAt, answeredAt: new Date() },
      });
      return;
    }

    // Only once the event is claimed: this asks Slack for names.
    const asTyped = await readableQuestion(event, botToken, botUserId);
    if (asTyped && asTyped !== question) {
      question = asTyped;
      await prisma.dispatchExchange.update({ where: { id: exchangeId }, data: { question } });
    }

    const isExternal = await isExternalChannel(botToken, event.channel, event.channel_type);
    const resolved = await resolveSlackAskerDetailed(botToken, workspaceId, event.user ?? null);
    const asker = "user" in resolved ? resolved.user : null;
    const askerTimeZone = "user" in resolved ? resolved.timeZone : undefined;
    const askerUserId = asker?.id ?? null;

    // Couldn't tell who is asking: say exactly why (a missing Slack permission reads very
    // differently from "no Foundry account"), and answer nothing about any client.
    if ("problem" in resolved && !isExternal) {
      const notice = buildDispatchNotice(askerProblemMessage(resolved.problem));
      await postMessage(botToken, { channel: event.channel, ...(replyThreadTs ? { thread_ts: replyThreadTs } : {}), text: notice.text, blocks: notice.blocks });
      await prisma.dispatchExchange.update({
        where: { id: exchangeId },
        data: {
          status: "error",
          error: `asker:${resolved.problem.kind}${resolved.problem.kind === "slack_error" ? `:${resolved.problem.error}` : ""}`.slice(0, 200),
          latencyMs: Date.now() - startedAt,
          answeredAt: new Date(),
        },
      });
      return;
    }

    // The assistant (tools, proposals, chats) when it's switched on for this person and the
    // question is about one of their clients; otherwise the status answer below. External
    // channels and unknown askers never reach the assistant: the answer below refuses them.
    if (asker && !isExternal && event.user) {
      const { answerInSlack } = await import("@/server/dispatch/assistant/slack");
      const outcome = await answerInSlack({
        workspaceId,
        botToken,
        asker,
        askerSlackId: event.user,
        channelId: event.channel,
        channelType: event.channel_type,
        threadTs,
        inThread: Boolean(event.thread_ts),
        question,
        messageTs: event.ts,
        botUserId,
        timeZone: askerTimeZone,
        exchangeId,
      });
      if (outcome === "handled") return;
    }

    const result = await answerQuestion({
      workspaceId,
      question,
      channelId: event.channel,
      isExternalChannel: isExternal,
      channelType: event.channel_type,
      asker,
    });

    const payload =
      result.status === "answered" && result.answer
        ? buildDispatchAnswer({
            subjectLabel: result.subject?.label ?? "Foundry",
            headline: result.answer.headline,
            bullets: result.answer.bullets,
            unverified: result.answer.unverified,
            href: result.subject?.kind === "client" ? `/app/portal/${result.subject.slug}/tasks` : null,
            aiModel: result.aiModel,
            cached: result.cached,
          })
        : buildDispatchNotice(result.message ?? "I couldn't answer that one.");

    // An answer carries client data, so it is only posted where that client's own team reads
    // it. Notices carry none and always go in the thread.
    const delivery =
      result.status === "answered" && result.subject
        ? deliveryFor({
            channelType: event.channel_type,
            channelId: event.channel,
            subject: result.subject,
            subjectInternalChannelIds: await internalChannelIds(workspaceId, result.subject),
          })
        : "thread";

    let posted: Awaited<ReturnType<typeof postMessage>>;
    if (delivery === "dm" && event.user) {
      posted = await postPrivately(botToken, event.user, payload);
      const note = buildDispatchNotice(
        posted.ok
          ? "I've sent you my answer by direct message, because people in this channel may not have the same access as you."
          : "I couldn't send you a direct message, and I won't post the answer here because people in this channel may not have the same access as you. Ask me in a DM.",
      );
      await postMessage(botToken, { channel: event.channel, ...(replyThreadTs ? { thread_ts: replyThreadTs } : {}), text: note.text, blocks: note.blocks });
    } else {
      posted = await postMessage(botToken, {
        channel: event.channel,
        ...(replyThreadTs ? { thread_ts: replyThreadTs } : {}),
        text: payload.text,
        blocks: payload.blocks,
      });
    }
    if (!posted.ok) console.warn("[dispatch] post failed", posted.error);

    await prisma.dispatchExchange.update({
      where: { id: exchangeId },
      data: {
        askerUserId,
        status: result.status,
        subjectKind: result.subject?.kind ?? "none",
        subjectId: result.subject && result.subject.kind !== "workspace" ? result.subject.id : null,
        subjectLabel: result.subject?.label ?? null,
        answer: result.answer ? [result.answer.headline, ...result.answer.bullets].join("\n") : result.message,
        unverified: result.answer?.unverified ?? undefined,
        // Counts + blind-spot kinds only — the audit row records what was known, not a
        // second copy of the client's data.
        evidence: result.evidence
          ? {
              counts: result.evidence.counts,
              blindSpots: result.evidence.blindSpots.map((b) => b.kind),
              truncated: result.evidence.truncated,
              foremanFindings: result.evidence.foremanFindings.length,
            }
          : undefined,
        aiModel: result.aiModel,
        cached: result.cached,
        latencyMs: Date.now() - startedAt,
        error: posted.ok ? null : `slack:${posted.error ?? "unknown"}`,
        answeredAt: new Date(),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[dispatch] handler failed", message);
    await prisma.dispatchExchange
      .update({
        where: { id: exchangeId },
        data: { status: "error", error: message, latencyMs: Date.now() - startedAt, answeredAt: new Date() },
      })
      .catch(() => undefined);
    // Tell the asker rather than leaving the mention hanging — silence reads as "ignored".
    const notice = buildDispatchNotice("Something went wrong answering that. It's logged in Foundry.");
    await postMessage(botToken, {
      channel: event.channel,
      ...(replyThreadTs ? { thread_ts: replyThreadTs } : {}),
      text: notice.text,
      blocks: notice.blocks,
    }).catch(() => undefined);
  }
}

/**
 * The question as the person sees it: people by name, links and "&" as typed. Slack sends a tagged
 * person as a bare id, so "what's @Howard working on?" used to arrive as "what's working on?".
 */
async function readableQuestion(event: SlackInnerEvent, botToken: string, botUserId: string | null): Promise<string> {
  const { slackNames } = await import("./thread-context");
  const { formatSlackText } = await import("@/server/slack-channel-updates");
  let text = event.text ?? "";
  if (botUserId) text = text.replace(new RegExp(`<@${botUserId}(?:\\|[^>]*)?>`, "g"), " ");
  const ids = mentionedSlackUserIds(text, botUserId);
  const names = ids.length ? await slackNames(botToken, ids) : new Map<string, string>();
  const words = formatSlackText(text, names).replace(/[^\S\n]+/g, " ").trim();
  const files = event.files?.length ?? 0;
  const note = files ? `(They attached ${files === 1 ? "a file" : `${files} files`} in Slack, which you can't open. Say so if the question needs it.)` : "";
  return [words, note].filter(Boolean).join("\n");
}

/**
 * Whether posting here would reach people outside Gitwork. `is_ext_shared` is the Slack Connect
 * signal; `is_shared` alone also covers internal org-wide shares, so it is not sufficient.
 * On ANY failure to determine this we return true — fail closed, because the cost of guessing
 * wrong is internal delivery state landing in front of a client.
 */
async function isExternalChannel(
  botToken: string,
  channelId: string,
  channelType: string | undefined,
): Promise<boolean> {
  if (channelType === "im") return false; // a DM with a workspace member
  try {
    const info = await conversationsInfo(botToken, channelId);
    if (!info.ok || !info.data.channel) return true;
    return info.data.channel.is_ext_shared === true;
  } catch {
    return true;
  }
}

/** The subject client's own internal channel(s): the only channels an answer about it is posted in. */
async function internalChannelIds(
  workspaceId: string,
  subject: { kind: string; id?: string },
): Promise<(string | null)[]> {
  if (subject.kind !== "client" || !subject.id) return [];
  const client = await prisma.workspaceClient.findFirst({
    where: { id: subject.id, workspaceId },
    select: { slackInternalChannelId: true, slackChannelId: true },
  });
  return client ? [client.slackInternalChannelId, client.slackChannelId] : [];
}

/** Post a payload to the asker's DM with the bot. */
async function postPrivately(
  botToken: string,
  slackUserId: string,
  payload: { text: string; blocks: unknown[] },
): Promise<Awaited<ReturnType<typeof postMessage>>> {
  const dm = await openDirectMessage(botToken, slackUserId);
  const channel = dm.data.channel?.id;
  if (!dm.ok || !channel) return { ok: false, error: dm.error ?? "no-dm-channel", data: {} };
  return postMessage(botToken, { channel, text: payload.text, blocks: payload.blocks });
}
