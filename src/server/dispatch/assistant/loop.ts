/**
 * One Dispatch question, start to finish: the model reads with tools, proposes changes, and
 * answers, streaming as it goes. Used by the in-app panel and by Slack.
 *
 * Cost (a $200 pot shared with every AI feature):
 *   - Claude Haiku 5.5 answers most chats; Sonnet 5.5 only code and design-against-build ones
 *     (src/lib/dispatch/model.ts). The model is fixed per chat.
 *   - The system prompt and the tool list are identical for every person and question, with a
 *     cache breakpoint after them, so every question after the first in a 5-minute window reads
 *     them at a tenth of the price. Who is asking and about which client goes in the first user
 *     message, after the cached part (prompt.ts). Automatic caching covers the growing chat.
 *   - Effort "low", answers kept short by instruction, results capped (redact.ts), at most
 *     MAX_TOOL_ROUNDS calls, and chats capped in length.
 *   - Every call is logged against the person with module DISPATCH (Analytics → AI usage).
 *
 * History is append-only and replayed exactly as received (thinking blocks included): Sonnet 5.5
 * checks that earlier turns weren't edited.
 *
 * Other providers (§397): a business with no Anthropic key answers on OpenAI or Gemini
 * (src/server/assistant-model). The chat is still stored in Anthropic's block shape and translated
 * on the way out; a chat stays on the provider it started on.
 */

import { repairHistory } from "@/lib/dispatch/repair-history";
import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import { DISPATCH_SYSTEM_PROMPT, chatContext, roomFor } from "@/lib/dispatch/prompt";
import { nowLine } from "@/lib/dispatch/time";
import {
  MAX_CHAT_MESSAGES,
  MAX_CHAT_TOKENS,
  MAX_IMAGES_PER_QUESTION,
  MAX_OUTPUT_TOKENS,
  MAX_QUESTION_CHARS,
  MAX_TOOL_ROUNDS,
  QUESTIONS_PER_HOUR,
  roughTokens,
} from "@/lib/dispatch/limits";
import { DISPATCH_MODELS } from "@/server/ai-provider";
import {
  ASSISTANT_MODELS,
  chatModel,
  ASSISTANT_PROVIDER_NAMES,
  NO_ASSISTANT_KEY,
  assistantModel,
  chooseAssistantProvider,
  keyGoneFor,
  providerOfModel,
  type ModelTool,
} from "@/server/assistant-model";
import { approvedBlock, matchApproved, tuningPromptBlock, type TuningConfig } from "@/lib/dispatch/tuning-config";
import { chooseDispatchTier } from "@/lib/dispatch/model";
import { recordAiUsage } from "@/server/ai-usage";
import { describeAiError } from "@/lib/ai-error-words";
import { taskRef } from "@/lib/format";
import { roleLabelForMember } from "@/server/roles";
import type { DispatchScope } from "./scope";
import { runRound } from "./round";
import { runTool, toolDefinitions, toolStatus, type ProposedActionCard, type ToolOutcome, type ToolImage, type ToolSource } from "./tools";

/** What a test question (§305) may not do: write the asker's memories. */
const DRY_RUN_BLOCKED = new Set(["remember", "forget"]);
const DRY_RUN_REFUSAL: ToolOutcome = { text: "Not available in a test question.", isError: true };
import {
  appendMessage,
  createConversation,
  getOwnConversation,
  loadMessages,
  questionsInLastHour,
} from "./store";

export interface TurnEmitter {
  /** The conversation this question belongs to (sent first, so a new chat gets its id). */
  conversation(id: string): void;
  text(delta: string): void;
  status(text: string): void;
  action(card: ProposedActionCard): void;
  sources(list: ToolSource[]): void;
  /** A problem worth showing the person, in plain words. */
  notice(text: string): void;
  /** The chat moved to another of the person's clients (switch_client, §164). */
  client?(c: { slug: string; name: string }): void;
}

export interface TurnInput {
  scope: DispatchScope;
  question: string;
  conversationId?: string | null;
  /** The task the panel was opened from, if any (named in the chat context). */
  focusTaskId?: string | null;
  slack?: { channelId: string; threadTs: string };
  /** The asker's timezone as Slack or the browser reports it right now (§174), if known. */
  timeZone?: string | null;
  /** What was said around the question in Slack, already wrapped as a <source> (§172). */
  slackContext?: string | null;
  /**
   * Tune Dispatch (§305): the vocabulary, rules and approved answers to answer with. Left out,
   * the business's latest PUBLISHED version is used; test questions pass the draft.
   */
  tuning?: TuningConfig;
  /**
   * A test question (§305): nothing it does may outlast it. The asker's memories are neither read
   * nor written (no remember/forget), so a test answers the same whoever runs it.
   */
  dryRun?: boolean;
  /** Return this question's turn number in the chat (Slack's rating buttons, §305). */
  wantTurn?: boolean;
  /** Pictures the person attached (already checked: src/lib/dispatch/images.ts). */
  images?: { mediaType: ToolImage["mediaType"]; data: string }[];
  emit: TurnEmitter;
}

export class DispatchLimitError extends Error {
  readonly status = 429;
}

type Block = Anthropic.Beta.BetaContentBlockParam;
type Param = Anthropic.Beta.BetaMessageParam;

/** "failed" = the model call failed (the person was told why); "no_key" = no key for any provider. */
export type TurnOutcome = "answered" | "failed" | "no_key";

export async function runTurn(
  input: TurnInput,
): Promise<{ conversationId: string; outcome: TurnOutcome; model: string; clientName: string; turn?: number }> {
  const { emit } = input;
  // The client the chat is on. It can change mid-question (switch_client, §164), and every tool
  // after that works on the new one.
  let scope = input.scope;
  // Their own timezone (§174): the "now" they're told, and the times tools show them.
  const { askerTimeZone } = await import("./time-zone");
  const timeZone = await askerTimeZone(scope.user, input.timeZone);
  scope = { ...scope, timeZone };
  const question = input.question.trim().slice(0, MAX_QUESTION_CHARS);
  if (!question) throw new DispatchLimitError("That came through empty. What did you want to ask?");

  if ((await questionsInLastHour(scope.user)) >= QUESTIONS_PER_HOUR) {
    throw new DispatchLimitError(
      `That's ${QUESTIONS_PER_HOUR} questions in the last hour, which is the most I take from one person (it keeps the AI bill sensible). Give it a few minutes and I'm all yours again.`,
    );
  }
  // The optional hard stop on the AI budget (§357). Every caller (the panel, Slack, the MCP, test
  // runs) comes through here, so this one check covers them all.
  const { budgetStopReason } = await import("./budget");
  const stopped = await budgetStopReason(scope.user.workspaceId);
  if (stopped) throw new DispatchLimitError(stopped);
  // The workspace gate (§368), here for the same reason: every caller meets at runTurn. A
  // suspended business, or one read-only for billing, gets the gate's own words, not an answer.
  const { workspaceRefusal } = await import("@/server/workspaces/gate");
  const refused = await workspaceRefusal(scope.user.workspaceId, "write");
  if (refused) throw new DispatchLimitError(refused);

  // ── Which AI answers (§397): Anthropic if there's a key, else OpenAI or Gemini ──
  const ws = await prisma.workspace.findUnique({
    where: { id: scope.user.workspaceId },
    select: { anthropicApiKey: true, openaiApiKey: true, geminiApiKey: true, aiProvider: true, platformAiKeysAllowed: true, dispatchConfig: true },
  });

  // ── The conversation ──
  let conversationId: string;
  /** Set when this question moves an existing chat to another client. */
  let movedTo: string | null = null;
  let history: { role: "user" | "assistant"; content: unknown }[] = [];
  // The model is chosen from the chat's first question and kept for the chat (model.ts).
  let model: string;
  if (input.conversationId) {
    const conv = await getOwnConversation(scope.user, input.conversationId);
    // A chat isn't locked to one client (§164): asked about another of the person's clients
    // (the caller opened a scope for it, so access is already checked), it carries on there.
    if (conv.clientId !== scope.client.id) {
      await prisma.dispatchConversation.update({ where: { id: conv.id }, data: { clientId: scope.client.id } });
      movedTo = scope.client.name;
    }
    conversationId = conv.id;
    // Chats from before the Haiku switch carry on with the model they started with.
    model = chatModel(conv.model ?? DISPATCH_MODELS.deep);
    history = repairHistory(await loadMessages(conv.id));
    if (history.length >= MAX_CHAT_MESSAGES || roughTokens(history) >= MAX_CHAT_TOKENS) {
      throw new DispatchLimitError(
        "This chat has got long, and from here every answer gets slower and dearer. Start a new chat (the pencil, top right) and carry on: I'll still have everything in Foundry to hand.",
      );
    }
  } else {
    // No key at all: the chat still starts, so the person sees why (no_key, below).
    const provider = chooseAssistantProvider(ws)?.provider ?? "ANTHROPIC";
    model = ASSISTANT_MODELS[provider][chooseDispatchTier({ question, pictures: input.images?.length ?? 0 })];
    const conv = await createConversation(scope.user, {
      clientId: scope.client.id,
      surface: scope.surface,
      title: question.replace(/\s+/g, " ").slice(0, 80),
      model,
      slackChannelId: input.slack?.channelId,
      slackThreadTs: input.slack?.threadTs,
    });
    conversationId = conv.id;
  }
  emit.conversation(conversationId);

  // ── This question ──
  const firstTurn = history.length === 0;
  const content: Block[] = [];
  if (firstTurn) {
    const focus = input.focusTaskId
      ? scope.company
        ? null
        : await prisma.task.findFirst({
          where: { id: input.focusTaskId, clientId: scope.client.id, workspaceId: scope.user.workspaceId },
          select: { id: true, title: true },
        })
      : null;
    const { ownClients, activeOnly } = await import("./own-clients");
    const { clientTeam } = await import("@/server/client-team");
    const { peopleContext } = await import("./people-context");
    const { listMemories } = await import("./memory");
    const [own, team, people, memories] = await Promise.all([
      ownClients(scope.user).then(activeOnly),
      scope.company ? Promise.resolve([] as Awaited<ReturnType<typeof clientTeam>>) : clientTeam(scope.user.workspaceId, scope.client.id),
      peopleContext(scope.user),
      input.dryRun ? Promise.resolve([] as Awaited<ReturnType<typeof listMemories>>) : listMemories(scope.user),
    ]);
    content.push({
      type: "text",
      text: chatContext({
        askerName: scope.user.name ?? scope.user.email,
        roleLabel: await roleLabelForMember(scope.user),
        askerTitle: people.askerTitle,
        leadership: people.leadership,
        // Not in a channel: an admin's whole-workspace view isn't for everyone reading it.
        fullAccess: scope.isAdmin && !scope.inChannel,
        memories: memories.map((m) => m.text),
        clientName: scope.client.name,
        clientCount: own.length,
        room: roomFor(scope),
        team: team.map((t) => t.name),
        today: nowLine(new Date(), timeZone),
        focusTask: focus ? { ref: taskRef(focus.id), title: focus.title } : null,
        company: scope.company,
      }),
    });
  }
  if (movedTo && scope.company) {
    content.push({
      type: "text",
      text: `<chat_context>\nNow on: the whole company (${movedTo}), no client. Lookups that work on one client aren't available.\n</chat_context>`,
    });
  } else if (movedTo) {
    const { clientTeam } = await import("@/server/client-team");
    const team = (await clientTeam(scope.user.workspaceId, scope.client.id)).map((t) => t.name).slice(0, 20);
    content.push({
      type: "text",
      text: `<chat_context>\nNow on client: ${movedTo}${team.length ? `\n${movedTo}'s team: ${team.join(", ")}` : ""}\n</chat_context>`,
    });
  }
  if (input.slackContext) content.push({ type: "text", text: input.slackContext });
  // Tune Dispatch (§305): this business's words and rules, and any approved answer that matches.
  const tuning = input.tuning ?? (await (await import("@/server/dispatch/tuning-config")).liveTuning(scope.user.workspaceId));
  // A whole-company chat gets only the approved answers for every client (§346).
  const matched = matchApproved(tuning, question, scope.company ? null : scope.client.id);
  const approved = approvedBlock(matched);
  if (approved) content.push({ type: "text", text: approved });
  // Count what it was handed (§307), so Tune Dispatch can say which answers earn their place.
  // Never from a test run: those would count the draft, not what people asked.
  if (matched.length && !input.dryRun) {
    const workspaceId = scope.user.workspaceId;
    void prisma.dispatchApprovedUse
      .createMany({ data: matched.map((m) => ({ workspaceId, approvedId: m.answer.id })) })
      .catch((err: unknown) => console.error("[dispatch] approved-answer use not recorded", err));
  }
  const tuningBlock = tuningPromptBlock(tuning);
  const attached = (input.images ?? []).slice(0, MAX_IMAGES_PER_QUESTION);
  for (const img of attached) {
    content.push({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } });
  }
  content.push({ type: "text", text: question });
  await appendMessage(conversationId, "user", content, { question: true });
  // This question's own turn, counted now: a later message in the same thread can't shift it.
  let turn: number | undefined;
  if (input.wantTurn) {
    const { chatTurns } = await import("@/lib/dispatch/tuning");
    const rows = await prisma.dispatchMessage.findMany({ where: { conversationId }, orderBy: { createdAt: "asc" }, select: { role: true, content: true } });
    turn = chatTurns(rows).length - 1;
  }
  const messages: Param[] = [...(history as Param[]), { role: "user", content }];

  // ── The key: the business's own, for the provider this chat is on ──
  // A chat keeps its model (§157), and so its provider: its history is in that provider's shape.
  const chatProvider = providerOfModel(model) ?? "ANTHROPIC";
  const chosen = chooseAssistantProvider(ws, chatProvider);
  if (!chosen) {
    emit.notice(chooseAssistantProvider(ws) ? keyGoneFor(chatProvider) : `Dispatch ${NO_ASSISTANT_KEY}.`);
    return { conversationId, outcome: "no_key", model, clientName: scope.client.name };
  }
  const ai = assistantModel(chosen);
  // The everyday model answers without thinking (cheapest; it isn't needed to look things up).
  // The deeper one thinks briefly.
  const thinking = model !== ASSISTANT_MODELS[chatProvider].everyday;
  const tools = toolDefinitions().filter((t) => !(input.dryRun && DRY_RUN_BLOCKED.has(t.name))) as ModelTool[];

  // Shared by every tool call in this question: attached pictures already used some slots.
  const { disabledSources } = await import("@/lib/dispatch/sources");
  const stored = ws?.dispatchConfig && typeof ws.dispatchConfig === "object" ? (ws.dispatchConfig as Record<string, unknown>) : {};
  const toolCtx = {
    conversationId,
    imagesLeft: MAX_IMAGES_PER_QUESTION - attached.length,
    // Sources a Super Admin switched off in Dispatch → Knowledge base (§244).
    disabledSources: disabledSources(stored.disabledSources),
  };

  // Text from an earlier round (before a lookup) and the next round's are separate paragraphs.
  let wroteText = false;

  for (let round = 1; round <= MAX_TOOL_ROUNDS; round++) {
    const lastRound = round === MAX_TOOL_ROUNDS;
    let roundStarted = false;
    const started = Date.now();
    let final: Awaited<ReturnType<typeof ai.step>>;
    try {
      final = await ai.step({
        model,
        maxTokens: MAX_OUTPUT_TOKENS,
        // Cached prefix: tools, then this exact text. Never put anything per-person here.
        // The business's tuning (§305) is a second block with its own cache point, so the shared
        // prompt above stays cached across every business. (OpenAI and Gemini cache a repeated
        // prefix on their own.)
        system: [
          { type: "text", text: DISPATCH_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
          ...(tuningBlock ? [{ type: "text" as const, text: tuningBlock, cache_control: { type: "ephemeral" as const } }] : []),
        ],
        tools,
        // On the last allowed round the model must answer with what it has.
        toolChoiceNone: lastRound,
        messages,
        thinking,
        effort: "low",
        // Automatic caching for the growing conversation.
        cacheConversation: true,
        onText: (delta) => {
          if (!roundStarted && wroteText) emit.text("\n\n");
          roundStarted = true;
          wroteText = true;
          emit.text(delta);
        },
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      recordAiUsage({
        module: "DISPATCH",
        workspaceId: scope.user.workspaceId,
        userId: scope.user.id,
        operation: scope.surface,
        provider: ai.provider.toLowerCase(),
        model,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
        latencyMs: Date.now() - started,
        success: false,
        errorKind: raw.slice(0, 120),
      });
      emit.notice(ai.provider === "ANTHROPIC" ? describeAiError(raw) : `${ASSISTANT_PROVIDER_NAMES[ai.provider]}: ${describeAiError(raw)}`);
      return { conversationId, outcome: "failed", model, clientName: scope.client.name };
    }

    const usage = final.usage;
    recordAiUsage({
      module: "DISPATCH",
      workspaceId: scope.user.workspaceId,
      userId: scope.user.id,
      operation: scope.surface,
      provider: final.provider,
      model: final.model || model,
      usage,
      latencyMs: Date.now() - started,
      success: final.stop !== "refusal",
    });

    // Stored exactly as received, so the history replays unchanged — except a reply that stopped
    // for any reason other than tool_use (ran out of tokens mid-call, say) loses its tool_use
    // blocks: nothing will answer them, and a tool_use with no tool_result makes every later
    // turn in this chat fail at the provider.
    if (final.stop !== "tool_use") final = { ...final, content: withoutUnansweredCalls(final.content) };
    await appendMessage(conversationId, "assistant", final.content, {
      input: usage.inputTokens,
      output: usage.outputTokens,
      cacheRead: usage.cachedInputTokens,
      cacheWrite: usage.cacheWriteTokens ?? 0,
    });
    messages.push({ role: "assistant", content: final.content });

    if (final.stop === "refusal") {
      emit.text("\n\nI can't answer that one: the AI I run on turned it down. Try asking it another way, or tell me more about what you're after.");
      break;
    }
    if (final.stop !== "tool_use") break;

    // ── Run every tool the model asked for, together, as the asker ──
    const calls = final.content.filter((b): b is Anthropic.Beta.BetaToolUseBlockParam => b.type === "tool_use");
    for (const c of calls) emit.status(toolStatus(c.name));
    // A switch_client in the round runs first, and the rest on the client it moved to (§400).
    const outcomes = await runRound(
      calls.map((c) => ({ name: c.name, input: c.input })),
      scope,
      (on, c) => (input.dryRun && DRY_RUN_BLOCKED.has(c.name) ? Promise.resolve(DRY_RUN_REFUSAL) : runTool(on, c.name, c.input, toolCtx)),
      (switched) => ({ ...switched, timeZone }),
    );
    const results: Block[] = outcomes.map((o, i) => ({
      type: "tool_result",
      tool_use_id: calls[i].id,
      // A picture goes back with its text, for the model to look at.
      content: o.images?.length
        ? [
            { type: "text" as const, text: o.text },
            ...o.images.map((img) => ({ type: "image" as const, source: { type: "base64" as const, media_type: img.mediaType, data: img.data } })),
          ]
        : o.text,
      ...(o.isError ? { is_error: true } : {}),
    }));
    // Next is the last round, where no more lookups are allowed. Say so, or the model answers
    // as if mid-search (the live test got "Try the repo structure." and nothing else). A text
    // block after the tool results is append-only, so the cache and thinking are untouched.
    if (round + 1 === MAX_TOOL_ROUNDS) {
      results.push({
        type: "text",
        text: "That was your last lookup for this question. Answer now with what you found. Say plainly what you couldn't find or open and why, and what the person could do next.",
      });
    }
    for (const o of outcomes) {
      if (o.action) emit.action(o.action);
      if (o.sources?.length) emit.sources(o.sources);
    }
    // switch_client: the rest of this question, and the chat from now on, is about that client.
    const switched = outcomes.find((o) => o.switchTo)?.switchTo;
    if (switched && switched.client.id !== scope.client.id) {
      scope = { ...switched, timeZone };
      await prisma.dispatchConversation.update({ where: { id: conversationId }, data: { clientId: scope.client.id } });
      emit.client?.({ slug: scope.client.slug, name: scope.client.name });
    }
    // All results in ONE user message (splitting them teaches the model to stop calling tools
    // in parallel).
    await appendMessage(conversationId, "user", results);
    messages.push({ role: "user", content: results });
  }

  return { conversationId, outcome: "answered", model, clientName: scope.client.name, turn };
}

/**
 * A reply's blocks without the tool calls nobody will run. Text (and thinking) stay; if no text is
 * left, a short note stands in, because an assistant message needs some content and a text block
 * can't be empty.
 */
export function withoutUnansweredCalls(content: Anthropic.Beta.BetaContentBlockParam[]): Anthropic.Beta.BetaContentBlockParam[] {
  if (!content.some((b) => b.type === "tool_use")) return content;
  // Empty text blocks go too: the provider refuses them.
  const kept = content.filter((b) => b.type !== "tool_use" && !(b.type === "text" && !b.text.trim()));
  const hasText = kept.some((b) => b.type === "text");
  return hasText ? kept : [...kept, { type: "text", text: "(I ran out of room before I could finish that lookup.)" }];
}

/** Plain text of the latest assistant reply in stored content blocks (for Slack). */
export function replyText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return (content as { type?: string; text?: string }[])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
}

