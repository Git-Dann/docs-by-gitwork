/**
 * Slack interactivity dispatcher.
 *
 * The route hands us the parsed payload via `after()`, so we have unlimited time.
 * Handlers:
 *   - task.viewNotes  → open a read-only modal with description / acceptance / comments
 *   - task.addComment → open a modal with a text-area; on submit, persist via createTaskComment
 *   - task.markDone / task.markInReview → updateTask status + re-render the original card
 *   - task.openInFoundry → URL-only, no server work
 *
 * Resolves every action through SlackMessageRef so the channel + ts we received from
 * Slack are authoritative — we never trust a raw taskId from the client.
 */

import { slackWorkspaceForTeam } from "@/server/slack/workspace-routing";
import { columnNameFor, parseBoardColumns } from "@/lib/tasks/board-columns";
import { prisma } from "@/lib/prisma";
import { getSlackBotToken, openDirectMessage, openView, postMessage, updateMessage, deleteMessage, postEphemeral } from "./client";
import { resolveSlackAsker } from "./asker";
import {
  DISPATCH_SLACK_ACTIONS,
  isDispatchRateAction,
  isDispatchSlackAction,
  markActionDecided,
  markRated,
  parseRateValue,
  type SlackBlock as DispatchSlackBlock,
} from "@/lib/dispatch/slack-format";
import {
  SLACK_ACTIONS,
  buildAddCommentModal,
  buildNotesModal,
  buildStandupCard,
  decodeActionValue,
  type SlackActionId,
  type StandupTaskCardInput,
} from "./blocks";

export interface SlackInteractionPayload {
  type: "block_actions" | "view_submission" | "view_closed" | string;
  team?: { id?: string; domain?: string };
  user?: { id?: string; name?: string };
  trigger_id?: string;
  view?: {
    id?: string;
    callback_id?: string;
    private_metadata?: string;
    state?: { values?: Record<string, Record<string, { value?: string }>> };
  };
  actions?: Array<{
    action_id?: string;
    value?: string;
    type?: string;
    selected_option?: { value?: string };
  }>;
  container?: Record<string, unknown>;
  channel?: { id?: string };
  message?: { ts?: string; blocks?: unknown[] };
}

/**
 * Parse the form-urlencoded body Slack sends to interactive endpoints. The actual
 * JSON payload arrives inside a `payload=` field.
 */
export function parseInteractionBody(rawBody: string): SlackInteractionPayload | null {
  const params = new URLSearchParams(rawBody);
  const raw = params.get("payload");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SlackInteractionPayload;
  } catch {
    return null;
  }
}

/**
 * Overflow options pack `actionId|messageRefId:taskId` into a single value so one
 * action_id (`task.menu`) handles every option. Split on the first `|`.
 */
function parseOverflowValue(raw: string | undefined | null): {
  action: SlackActionId;
  messageRefId: string;
  taskId: string;
} | null {
  if (!raw) return null;
  const pipe = raw.indexOf("|");
  if (pipe <= 0) return null;
  const action = raw.slice(0, pipe);
  const decoded = decodeActionValue(raw.slice(pipe + 1));
  if (!decoded) return null;
  const known = (Object.values(SLACK_ACTIONS) as string[]).includes(action);
  if (!known) return null;
  return { action: action as SlackActionId, ...decoded };
}

/**
 * Look up the workspace whose Slack team id matches the payload (Gitwork's own while its
 * team id is unrecorded; src/server/slack/workspace-routing.ts). Returns null if no
 * workspace is connected.
 */
async function resolveWorkspaceForPayload(payload: SlackInteractionPayload) {
  // By Slack team id, never "the first workspace with a token" (§270).
  const ws = await slackWorkspaceForTeam(payload.team?.id, { id: true, slackBotToken: true, slackBotTokenEncrypted: true });
  if (!ws) return null;
  const token = getSlackBotToken(ws);
  if (!token) return null;
  return { workspaceId: ws.id, token };
}

/** Re-render the original standup card so a status change is reflected visually. */
async function refreshStandupCard(opts: {
  token: string;
  channelId: string;
  messageTs: string;
  workspaceId: string;
}): Promise<void> {
  // Find every task this card carries (one SlackMessageRef per task per message).
  const refs = await prisma.slackMessageRef.findMany({
    where: {
      workspaceId: opts.workspaceId,
      channelId: opts.channelId,
      messageTs: opts.messageTs,
    },
    include: {
      task: {
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          boardColumnId: true,
          dueDate: true,
          featureBlock: { select: { name: true } },
          client: { select: { slug: true, name: true, taskBoardColumns: true } },
        },
      },
    },
  });
  if (refs.length === 0) return;
  const tasks: StandupTaskCardInput[] = refs.flatMap((r) => {
    if (!r.task) return [];
    // Title gets a light strikethrough when DONE so the visual change shows
    // even before Slack re-fetches; the status emoji also flips via `status`.
    const title = r.task.status === "DONE" ? `~${r.task.title}~` : r.task.title;
    return [
      {
        taskId: r.task.id,
        messageRefId: r.id,
        title,
        clientName: r.task.client.name,
        clientSlug: r.task.client.slug,
        blockName: r.task.featureBlock?.name ?? null,
        columnName: columnNameFor(
          { status: r.task.status === "UI_DONE" ? "IN_REVIEW" : r.task.status, boardColumnId: r.task.boardColumnId },
          parseBoardColumns(r.task.client.taskBoardColumns),
        ),
        dueDate: r.task.dueDate ? r.task.dueDate.toISOString().slice(0, 10) : null,
        status: r.task.status,
        description: r.task.description,
      },
    ];
  });

  const kind = refs[0].kind;
  const phase: "AM" | "PM" = kind === "STANDUP_PM" ? "PM" : "AM";
  // We don't know the original "who" / workdayLabel / weekPlan from the refs alone;
  // fall back to a minimal header. Phase 4 can persist those on the ref row.
  const card = buildStandupCard({
    phase,
    who: "Foundry",
    workdayLabel: refs[0].createdAt.toISOString().slice(0, 10),
    tasks,
  });
  await updateMessage(opts.token, {
    channel: opts.channelId,
    ts: opts.messageTs,
    text: card.text,
    blocks: card.blocks,
  });
}

/**
 * Delete a posted PM-updates card. The button's `value` is the SlackMessageRef
 * id (no taskId), so this is handled ahead of the task-based action parsing.
 * Anyone in the channel may click (guarded by a Slack confirm dialog) — there is
 * no Slack↔Foundry user mapping yet, so we can't scope it to a Foundry role. We
 * still authorise structurally: the ref must exist, belong to this workspace,
 * and be a PM_UPDATES card. Slack's channel/ts are used for the actual delete.
 */
async function handlePmUpdatesDelete(
  payload: SlackInteractionPayload,
  action: NonNullable<SlackInteractionPayload["actions"]>[number],
): Promise<void> {
  const refId = action.value;
  if (!refId) return;

  const ws = await resolveWorkspaceForPayload(payload);
  if (!ws) {
    console.info("[slack] no workspace token for pm-updates delete");
    return;
  }

  const ref = await prisma.slackMessageRef.findUnique({
    where: { id: refId },
    select: { id: true, workspaceId: true, channelId: true, messageTs: true, kind: true },
  });
  if (!ref || ref.workspaceId !== ws.workspaceId || (ref.kind !== "PM_UPDATES" && ref.kind !== "AM_UPDATES")) {
    console.info("[slack] daily-updates delete ref mismatch", { refId });
    return;
  }

  const channel = payload.channel?.id ?? ref.channelId;
  const ts = payload.message?.ts ?? ref.messageTs;
  await deleteMessage(ws.token, { channel, ts }).catch(() => undefined);
  await prisma.slackMessageRef.delete({ where: { id: ref.id } }).catch(() => undefined);
}

/**
 * Confirm or Cancel on a change Dispatch proposed. Honoured only for the Foundry member the
 * pressing Slack account resolves to, and only if that member is the one the proposal was made
 * for: decideAction refuses anyone else and re-checks every rule against the data as it is now.
 */
async function handleDispatchDecision(
  payload: SlackInteractionPayload,
  action: NonNullable<SlackInteractionPayload["actions"]>[number],
): Promise<void> {
  const actionId = action.value;
  const channel = payload.channel?.id;
  const slackUser = payload.user?.id;
  if (!actionId || !channel || !slackUser) return;
  const ws = await resolveWorkspaceForPayload(payload);
  if (!ws) return;
  const tell = (text: string) => postEphemeral(ws.token, { channel, user: slackUser, text }).catch(() => undefined);

  const asker = await resolveSlackAsker(ws.token, ws.workspaceId, slackUser);
  if (!asker) {
    await tell("I couldn't match your Slack account to Foundry, so I can't act on this.");
    return;
  }
  const { decideAction, ActionNotFoundError } = await import("@/server/dispatch/assistant/actions");
  let outcome: string;
  try {
    const decision = action.action_id === DISPATCH_SLACK_ACTIONS.CONFIRM ? "confirm" : "cancel";
    const result = await decideAction(asker, actionId, decision);
    outcome =
      result.status === "done"
        ? `Done: ${result.message}`
        : result.status === "running"
          ? result.message
          : result.status === "cancelled"
          ? result.message === "Already decided." ? "Already decided." : "Cancelled. Nothing was changed."
          : `Not done: ${result.message}`;
  } catch (err) {
    if (err instanceof ActionNotFoundError) {
      await tell("Only the person who asked Dispatch can confirm or cancel this.");
      return;
    }
    await tell("That didn't work. Try again from Foundry.");
    return;
  }
  const blocks = (payload.message?.blocks ?? []) as DispatchSlackBlock[];
  const ts = payload.message?.ts;
  if (ts && blocks.length) {
    await updateMessage(ws.token, { channel, ts, blocks: markActionDecided(blocks, actionId, outcome) }).catch(() => undefined);
  } else {
    await tell(outcome);
  }
}

/**
 * 👍 / 👎 on a Dispatch answer (§305). Only the person who asked can rate it: the rating reads
 * their own chat, exactly as the panel's does. The buttons are then replaced by what happened.
 */
async function handleDispatchRating(
  payload: SlackInteractionPayload,
  action: NonNullable<SlackInteractionPayload["actions"]>[number],
): Promise<void> {
  const target = parseRateValue(action.value);
  const channel = payload.channel?.id;
  const slackUser = payload.user?.id;
  if (!target || !channel || !slackUser) return;
  const ws = await resolveWorkspaceForPayload(payload);
  if (!ws) return;
  const tell = (text: string) => postEphemeral(ws.token, { channel, user: slackUser, text }).catch(() => undefined);
  const asker = await resolveSlackAsker(ws.token, ws.workspaceId, slackUser);
  if (!asker) {
    await tell("I couldn't match your Slack account to Foundry, so I can't take that rating.");
    return;
  }
  const rating = action.action_id === DISPATCH_SLACK_ACTIONS.RATE_UP ? "up" : "down";
  try {
    const { rateAnswer } = await import("@/server/dispatch/tuning");
    await rateAnswer(asker, { conversationId: target.conversationId, turn: target.turn, rating });
  } catch (err) {
    const { ConversationNotFoundError } = await import("@/server/dispatch/assistant/store");
    const { RatingTurnError } = await import("@/server/dispatch/tuning");
    if (err instanceof ConversationNotFoundError) await tell("Only the person who asked Dispatch can rate this answer.");
    else if (err instanceof RatingTurnError) await tell("That answer can't be rated any more.");
    else {
      console.error("[slack] Dispatch rating failed", err);
      await tell("That rating didn't go through. Try again in a moment.");
    }
    return;
  }
  const outcome = rating === "up" ? "👍 Rated helpful. Thanks." : "👎 Sent to your Super Admins for review. Thanks.";
  const blocks = (payload.message?.blocks ?? []) as DispatchSlackBlock[];
  const ts = payload.message?.ts;
  if (ts && blocks.length) await updateMessage(ws.token, { channel, ts, blocks: markRated(blocks, outcome) }).catch(() => undefined);
  else await tell(outcome);
}

async function handleBlockAction(
  payload: SlackInteractionPayload,
  action: NonNullable<SlackInteractionPayload["actions"]>[number],
): Promise<void> {
  if (isDispatchRateAction(action.action_id)) {
    await handleDispatchRating(payload, action);
    return;
  }
  if (isDispatchSlackAction(action.action_id)) {
    await handleDispatchDecision(payload, action);
    return;
  }
  // PM-updates delete carries just a ref id in `value` — resolve it before the
  // task-based parsing below (which expects "<messageRefId>:<taskId>").
  if (action.action_id === SLACK_ACTIONS.PM_UPDATES_DELETE) {
    await handlePmUpdatesDelete(payload, action);
    return;
  }

  // The overflow menu packs the action into selected_option.value as
  // "<actionId>|<messageRefId>:<taskId>". A bare button uses action.value.
  const parsed =
    parseOverflowValue(action.selected_option?.value) ?? parseOverflowValue(action.value);
  if (!parsed) {
    console.info("[slack] unparseable action", { action_id: action.action_id });
    return;
  }

  const ws = await resolveWorkspaceForPayload(payload);
  if (!ws) {
    console.info("[slack] no workspace token for interaction");
    return;
  }

  // Verify the message ref is real and belongs to this workspace.
  const ref = await prisma.slackMessageRef.findUnique({
    where: { id: parsed.messageRefId },
    include: {
      task: {
        select: {
          id: true,
          title: true,
          description: true,
          acceptanceCriteria: true,
          client: { select: { slug: true } },
          comments: {
            orderBy: { createdAt: "desc" },
            take: 3,
            include: { author: { select: { name: true, email: true } } },
          },
        },
      },
    },
  });
  if (!ref || ref.workspaceId !== ws.workspaceId || ref.taskId !== parsed.taskId || !ref.task) {
    console.info("[slack] message ref mismatch", { messageRefId: parsed.messageRefId });
    return;
  }

  const channelId = payload.channel?.id ?? ref.channelId;
  const messageTs = payload.message?.ts ?? ref.messageTs;

  switch (parsed.action) {
    case SLACK_ACTIONS.TASK_VIEW_NOTES: {
      if (!payload.trigger_id) return;
      await openView(ws.token, {
        trigger_id: payload.trigger_id,
        view: buildNotesModal({
          taskId: ref.task.id,
          clientSlug: ref.task.client.slug,
          title: ref.task.title,
          description: ref.task.description,
          acceptanceCriteria: ref.task.acceptanceCriteria,
          recentComments: ref.task.comments.map((c) => ({
            author: c.author?.name ?? c.author?.email ?? c.externalAuthor,
            body: c.body,
          })),
        }),
      });
      return;
    }

    case SLACK_ACTIONS.TASK_ADD_COMMENT: {
      if (!payload.trigger_id) return;
      await openView(ws.token, {
        trigger_id: payload.trigger_id,
        view: buildAddCommentModal({
          taskId: ref.task.id,
          clientSlug: ref.task.client.slug,
          title: ref.task.title,
        }),
      });
      return;
    }

    case SLACK_ACTIONS.TASK_MARK_DONE:
    case SLACK_ACTIONS.TASK_MARK_IN_REVIEW: {
      const targetStatus =
        parsed.action === SLACK_ACTIONS.TASK_MARK_DONE ? "DONE" : "IN_REVIEW";
      // §430: the press is honoured only for the active Foundry member the Slack account
      // resolves to, in this workspace; anyone else in the channel (a guest, a Slack Connect
      // user, a leaver) used to move the task. The change goes through updateTask, so the
      // member's client scope applies and startedAt/completedAt follow the board's rules.
      const slackUser = payload.user?.id;
      const asker = slackUser ? await resolveSlackAsker(ws.token, ws.workspaceId, slackUser) : null;
      if (!asker) {
        if (slackUser && channelId) {
          await postEphemeral(ws.token, {
            channel: channelId,
            user: slackUser,
            text: "I couldn't match your Slack account to an active Foundry member, so I can't change this task.",
          }).catch(() => undefined);
        }
        return;
      }
      try {
        const { updateTask } = await import("@/server/tasks");
        await updateTask(asker, ref.task.id, { status: targetStatus });
      } catch {
        if (channelId && slackUser) {
          await postEphemeral(ws.token, {
            channel: channelId,
            user: slackUser,
            text: "You can't change this task from Foundry, so it wasn't changed.",
          }).catch(() => undefined);
        }
        return;
      }
      await refreshStandupCard({
        token: ws.token,
        channelId,
        messageTs,
        workspaceId: ws.workspaceId,
      });
      // Best-effort ack as an ephemeral message would need response_url; skipped
      // for v1 — the card update is the visible signal.
      return;
    }

    case SLACK_ACTIONS.TASK_OPEN_IN_FOUNDRY:
      // URL action — Slack handles the navigation client-side. Server-side no-op.
      return;

    default:
      return;
  }
}

async function handleViewSubmission(payload: SlackInteractionPayload): Promise<void> {
  if (payload.view?.callback_id !== "task.addComment") return;
  const ws = await resolveWorkspaceForPayload(payload);
  if (!ws) return;

  // private_metadata carries { taskId, clientSlug } we stamped when opening the modal.
  let meta: { taskId?: string; clientSlug?: string } = {};
  try {
    meta = JSON.parse(payload.view.private_metadata ?? "{}") as typeof meta;
  } catch {
    return;
  }
  if (!meta.taskId) return;

  const body = payload.view.state?.values?.comment?.body?.value?.trim();
  if (!body) return;

  // §430: the comment is written as the active Foundry member the Slack account resolves to, in
  // this workspace, through addTaskComment, which checks the task is in that workspace and in the
  // member's client scope. It used to land anonymously on any task id the modal's metadata named.
  const asker = await resolveSlackAsker(ws.token, ws.workspaceId, payload.user?.id);
  if (!asker) return tellThem("your Slack account isn't matched to an active Foundry member");
  try {
    const { addTaskComment } = await import("@/server/tasks");
    await addTaskComment(asker, meta.taskId, `${body}\n\n_via Slack_`);
  } catch (err) {
    // Not their task (another workspace, or a client outside their scope), or it didn't save:
    // nothing is written.
    console.warn("[slack] comment not saved", err instanceof Error ? err.message : err);
    return tellThem("Foundry couldn't save it on that task, or you don't have access to it");
  }

  /** The form has already closed as if it worked, so give them their words back with the reason. */
  async function tellThem(why: string) {
    if (!ws?.token || !payload.user?.id) return;
    const dm = await openDirectMessage(ws.token, payload.user.id);
    const channel = dm.ok ? dm.data.channel?.id : undefined;
    if (channel) await postMessage(ws.token, { channel, text: `Your comment wasn't added: ${why}. Here's what you wrote:\n>${body!.replace(/\n/g, "\n>")}` });
  }
}

/**
 * Top-level dispatcher. Returns nothing — interactions are async, fire-and-forget
 * by design (the HTTP route has already responded 200 by the time we run).
 */
export async function handleInteraction(payload: SlackInteractionPayload): Promise<void> {
  try {
    if (payload.type === "block_actions") {
      for (const action of payload.actions ?? []) {
        await handleBlockAction(payload, action);
      }
      return;
    }
    if (payload.type === "view_submission") {
      await handleViewSubmission(payload);
      return;
    }
    if (payload.type === "view_closed") return;
    console.info("[slack] unknown_interaction_type", { type: payload.type });
  } catch (err) {
    // Never surface to Slack — the route already returned 200. Just log.
    console.warn("[slack] interaction handler failed", err);
  }
}
