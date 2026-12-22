/**
 * "Draft with Dispatch": writes a task's description or acceptance criteria from what Foundry
 * already holds, with a few read-only lookups into the client's project, Drive and code.
 * The pure parts (prompt, context pack, reply parsing) are in src/lib/dispatch/draft.ts.
 *
 * Runs as the person asking, through Dispatch's own scope: the same access gate as the panel,
 * the same per-call access re-check, and only the read-only tools in DRAFT_TOOL_NAMES. Nothing
 * is saved here; the caller shows the draft and the person decides.
 */

import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import { ASSISTANT_MODELS, ASSISTANT_PROVIDER_NAMES, NO_ASSISTANT_KEY, assistantModel, chooseAssistantProvider, type ModelTool } from "@/server/assistant-model";
import { recordAiUsage } from "@/server/ai-usage";
import { describeAiError } from "@/lib/ai-error-words";
import { releaseLabel } from "@/lib/tasks/releases";
import { isProductCard } from "@/lib/tasks/product-cards";
import { TASK_STATUS_LABELS, type TaskStatus } from "@/types/tasks";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { disabledSources } from "@/lib/dispatch/sources";
import { repoChoices } from "@/lib/dispatch/code";
import { clientSourceCount } from "@/server/dispatch/library";
import {
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_MAX_ROUNDS,
  DRAFT_SYSTEM_PROMPT,
  DRAFT_TOOL_NAMES,
  DRAFTS_PER_HOUR,
  draftBrief,
  parseDraftReply,
  type DraftField,
  type DraftTaskContext,
} from "@/lib/dispatch/draft";
import { openScope, type DispatchScope } from "./scope";
import { assertAssistantAvailable } from "./access-gate";
import { runTool, toolDefinitionsNamed, type ToolSource } from "./tools";
import { DispatchLimitError } from "./loop";

export interface DraftRequest {
  field: DraftField;
  /** An existing task. */
  taskId?: string | null;
  /** Or a task still being written in the form: its client and what's typed so far. */
  draft?: {
    clientId: string;
    title: string;
    parentId?: string | null;
    productCardId?: string | null;
    otherField?: string | null;
  } | null;
  /** What the person already typed in the field, to build on. */
  hint?: string | null;
}

export type DraftResult =
  | { kind: "draft"; text: string; sources: ToolSource[] }
  | { kind: "not_enough"; reason: string }
  | { kind: "unavailable"; reason: string };

// Per person, per process (one app container on the VPS). A ceiling on a stuck button, not a
// billing control: Dispatch's budget alerts (§159) already watch the spend.
const recent = new Map<string, number[]>();
function takeSlot(userId: string): boolean {
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const list = (recent.get(userId) ?? []).filter((t) => now - t < hour);
  if (list.length >= DRAFTS_PER_HOUR) {
    recent.set(userId, list);
    return false;
  }
  list.push(now);
  recent.set(userId, list);
  return true;
}

const statusLabel = (s: string) => TASK_STATUS_LABELS[s as TaskStatus] ?? s;

/** Everything about the task the model starts from, gathered without AI. */
async function gatherContext(user: EffectiveUser, req: DraftRequest): Promise<{ clientId: string; ctx: Omit<DraftTaskContext, "sources" | "clientName"> }> {
  const { field } = req;
  const other = (t: { description: string | null; acceptanceCriteria: string | null }) =>
    field === "description" ? t.acceptanceCriteria : t.description;

  let clientId: string;
  let base: Omit<DraftTaskContext, "sources" | "clientName" | "field">;
  let parentId: string | null = null;
  let cardId: string | null = null;
  let selfId: string | null = null;

  if (req.taskId) {
    const { getTask } = await import("@/server/tasks");
    const t = await getTask(user, req.taskId);
    clientId = t.client.id;
    selfId = t.id;
    parentId = t.parentId;
    cardId = isProductCard(t) ? t.id : (t.productCard?.id ?? null);
    base = {
      title: t.title,
      status: statusLabel(t.status),
      otherField: other(t),
      isProductCard: isProductCard(t),
      itemType: t.itemType,
      area: t.area,
      category: t.featureBlock?.name ?? null,
      release: t.release ? releaseLabel(t.release) : null,
      label: t.label,
      subtasks: t.subtasks.map((s) => `${s.title} (${statusLabel(s.status)})`),
      comments: t.comments.slice(-5).map((c) => ({ author: c.author?.name ?? "Someone", body: c.body })),
      blocked: t.blockedReason ? { ask: t.blockedReason, reply: t.blockedResponse } : null,
      scribe: t.scribeSource ? { meeting: t.scribeSource.meetingTitle, text: t.scribeSource.actionText } : null,
    };
  } else if (req.draft) {
    clientId = req.draft.clientId;
    parentId = req.draft.parentId ?? null;
    cardId = req.draft.productCardId ?? null;
    base = { title: req.draft.title, status: "New (not saved yet)", otherField: req.draft.otherField ?? null, isProductCard: false };
  } else {
    // The route requires one or the other; this is only reached by a direct caller's mistake.
    throw new Error("Draft needs a task or a task being written.");
  }

  // Parent, card and the card's other dev tasks: scoped to the same client and workspace.
  const where = { workspaceId: user.workspaceId, clientId };
  const [parent, card, related] = await Promise.all([
    parentId
      ? prisma.task.findFirst({ where: { ...where, id: parentId }, select: { title: true, description: true } })
      : null,
    cardId && cardId !== selfId
      ? prisma.task.findFirst({ where: { ...where, id: cardId }, select: { title: true, description: true, acceptanceCriteria: true } })
      : null,
    cardId
      ? prisma.task.findMany({
          where: { ...where, productCardId: cardId, archivedAt: null, ...(selfId ? { id: { not: selfId } } : {}) },
          select: { title: true, status: true },
          orderBy: { updatedAt: "desc" },
          take: 10,
        })
      : [],
  ]);
  return {
    clientId,
    ctx: {
      ...base,
      field,
      parent,
      card,
      related: related.map((r) => `${r.title} (${statusLabel(r.status)})`),
    },
  };
}

async function sourcesFor(scope: DispatchScope): Promise<DraftTaskContext["sources"]> {
  const [platforms, client, library] = await Promise.all([
    prisma.clientPlatform.findMany({ where: { clientId: scope.client.id, repoUrl: { not: null } }, select: { name: true, repoUrl: true } }),
    prisma.workspaceClient.findFirst({ where: { id: scope.client.id }, select: { googleDriveFolderUrl: true } }),
    clientSourceCount(scope.user.workspaceId, scope.client.id),
  ]);
  return {
    repos: repoChoices(platforms).map((r) => `${r.owner}/${r.repo}`),
    drive: Boolean(client?.googleDriveFolderUrl?.trim()),
    library,
  };
}

type Block = Anthropic.Beta.BetaContentBlockParam;
type Param = Anthropic.Beta.BetaMessageParam;

export async function draftTaskField(user: EffectiveUser, req: DraftRequest): Promise<DraftResult> {
  await assertAssistantAvailable(user);
  const { clientId, ctx } = await gatherContext(user, req);
  // The same gate as the panel: Dispatch for this person, and this client among theirs.
  const scope = await openScope(user, { id: clientId }, "web");

  if (!takeSlot(user.id)) {
    throw new DispatchLimitError(`That's ${DRAFTS_PER_HOUR} drafts in the last hour. Give it a few minutes.`);
  }
  // Drafts call the model directly, not through runTurn, so the hard stop (§357) is checked here too.
  const { budgetStopReason } = await import("./budget");
  const stopped = await budgetStopReason(user.workspaceId);
  if (stopped) throw new DispatchLimitError(stopped);
  // The workspace gate (§368): a suspended or read-only business drafts nothing.
  const { workspaceRefusal } = await import("@/server/workspaces/gate");
  const refused = await workspaceRefusal(user.workspaceId, "write");
  if (refused) throw new DispatchLimitError(refused);

  const ws = await prisma.workspace.findUnique({
    where: { id: user.workspaceId },
    select: { anthropicApiKey: true, openaiApiKey: true, geminiApiKey: true, aiProvider: true, platformAiKeysAllowed: true, dispatchConfig: true },
  });
  // Anthropic if there's a key, else OpenAI or Gemini (§397).
  const chosen = chooseAssistantProvider(ws);
  if (!chosen) return { kind: "unavailable", reason: `Dispatch ${NO_ASSISTANT_KEY}.` };

  const brief = draftBrief({ ...ctx, hint: req.hint?.trim() || null, clientName: scope.client.name, sources: await sourcesFor(scope) });
  const stored = ws?.dispatchConfig && typeof ws.dispatchConfig === "object" ? (ws.dispatchConfig as Record<string, unknown>) : {};
  const toolCtx = { conversationId: "", imagesLeft: 0, disabledSources: disabledSources(stored.disabledSources) };
  const allowed = new Set<string>(DRAFT_TOOL_NAMES);
  const tools = toolDefinitionsNamed(DRAFT_TOOL_NAMES) as ModelTool[];
  const model = ASSISTANT_MODELS[chosen.provider].everyday;
  const ai = assistantModel(chosen);
  const messages: Param[] = [{ role: "user", content: [{ type: "text", text: brief }] }];
  const sources = new Map<string, ToolSource>();
  let reply = "";

  for (let round = 1; round <= DRAFT_MAX_ROUNDS; round++) {
    const lastRound = round === DRAFT_MAX_ROUNDS;
    const started = Date.now();
    let final: Awaited<ReturnType<typeof ai.step>>;
    try {
      final = await ai.step({
        model,
        maxTokens: DRAFT_MAX_OUTPUT_TOKENS,
        // Cached prefix: tools, then this exact text.
        system: [{ type: "text", text: DRAFT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        tools,
        toolChoiceNone: lastRound,
        messages,
        thinking: false,
        effort: "low",
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      recordAiUsage({
        module: "DISPATCH",
        workspaceId: user.workspaceId,
        userId: user.id,
        operation: "draft",
        provider: chosen.provider.toLowerCase(),
        model,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
        latencyMs: Date.now() - started,
        success: false,
        errorKind: raw.slice(0, 120),
      });
      const words = describeAiError(raw);
      return { kind: "unavailable", reason: chosen.provider === "ANTHROPIC" ? words : `${ASSISTANT_PROVIDER_NAMES[chosen.provider]}: ${words}` };
    }
    recordAiUsage({
      module: "DISPATCH",
      workspaceId: user.workspaceId,
      userId: user.id,
      operation: "draft",
      provider: final.provider,
      model: final.model || model,
      usage: final.usage,
      latencyMs: Date.now() - started,
      success: final.stop !== "refusal",
    });

    reply = final.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    if (final.stop === "refusal") return { kind: "not_enough", reason: "Dispatch couldn't write this one." };
    if (final.stop !== "tool_use") break;

    messages.push({ role: "assistant", content: final.content });
    const calls = final.content.filter((b): b is Anthropic.Beta.BetaToolUseBlockParam => b.type === "tool_use");
    const outcomes = await Promise.all(
      calls.map((c) =>
        allowed.has(c.name)
          ? runTool(scope, c.name, c.input, toolCtx)
          : Promise.resolve({ text: `${c.name} isn't available while drafting.`, isError: true as const }),
      ),
    );
    for (const o of outcomes) for (const s of ("sources" in o ? o.sources : undefined) ?? []) sources.set(`${s.kind}:${s.id}`, s);
    const results: Block[] = outcomes.map((o, i) => ({
      type: "tool_result",
      tool_use_id: calls[i].id,
      content: o.text,
      ...(o.isError ? { is_error: true } : {}),
    }));
    if (round + 1 === DRAFT_MAX_ROUNDS) {
      results.push({ type: "text", text: `No more lookups. Write the field now from what you have, or reply with the NOT_ENOUGH line.` });
    }
    messages.push({ role: "user", content: results });
  }

  const parsed = parseDraftReply(reply);
  if (parsed.kind === "not_enough") return parsed;
  return { kind: "draft", text: parsed.text, sources: [...sources.values()].slice(0, 6) };
}

export interface DraftReadiness {
  /** Dispatch has something besides the title to draft from. */
  ready: boolean;
  /** What it would draft from, in plain words ("the card", "the client's code"), for the tooltip. */
  from: string[];
}

const NOT_READY: DraftReadiness = { ready: false, from: [] };

/**
 * Whether Dispatch has anything to draft from, worked out WITHOUT AI, so the button only appears
 * when it can help (Dan, Dec 2026: "it doesn't get in the way"). A bare title on a client with
 * no code or Drive linked shows nothing. Never throws: no access, no Dispatch, no button.
 */
export async function draftReadiness(user: EffectiveUser, req: Omit<DraftRequest, "field" | "hint">): Promise<DraftReadiness> {
  try {
    const { assistantAvailable } = await import("./access-gate");
    if (!(await assistantAvailable(user))) return NOT_READY;
    const { clientId, ctx } = await gatherContext(user, { ...req, field: "description" });
    const scope = await openScope(user, { id: clientId }, "web");
    const sources = await sourcesFor(scope);
    const from = [
      ctx.card && (ctx.card.description || ctx.card.acceptanceCriteria) ? "the card it delivers" : null,
      ctx.related?.length ? "related dev tasks" : null,
      ctx.parent?.description ? "the parent task" : null,
      ctx.subtasks?.length ? "its subtasks" : null,
      ctx.comments?.length ? "its notes" : null,
      ctx.scribe ? "the call it came from" : null,
      ctx.blocked ? "the client's reply" : null,
      sources.repos.length ? "the client's code" : null,
      sources.drive ? "the client's Drive" : null,
      sources.library ? "its sources of truth" : null,
    ].filter((s): s is string => Boolean(s));
    // The other field having real text is checked in the browser, which holds both fields.
    return { ready: from.length > 0, from };
  } catch {
    return NOT_READY;
  }
}
