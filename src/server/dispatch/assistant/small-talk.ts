/**
 * Dispatch talking when there's no client to go on (§167): a Slack channel that isn't a client's
 * own, or someone who isn't on any clients yet. Dan, 26 Nov 2026: "we do not have canned
 * responses... it needs to be more open in its conversation, not necessarily in its context".
 *
 * This used to be a fixed "Which client is this about? You're on A, B, C…" reply, which also
 * listed the person's clients in front of the whole channel. Now it's one model call, on the
 * cheap model, with the same cached prefix as every other question, and `tool_choice: none`:
 * nothing is looked up, so nothing about any client can come out of it. The context tells the
 * model where it is and to point project questions at the client's channel or a DM.
 *
 * Not stored as a chat (a chat belongs to a client); the Slack thread it's in is read instead,
 * so a reply in the thread still follows on (§172).
 */

import { prisma } from "@/lib/prisma";
import { DISPATCH_SYSTEM_PROMPT, noClientContext } from "@/lib/dispatch/prompt";
import { nowLine } from "@/lib/dispatch/time";
import { MAX_QUESTION_CHARS } from "@/lib/dispatch/limits";
import { ASSISTANT_MODELS, ASSISTANT_PROVIDER_NAMES, assistantModel, chooseAssistantProvider, type ModelTool } from "@/server/assistant-model";
import { recordAiUsage } from "@/server/ai-usage";
import { describeAiError } from "@/lib/ai-error-words";
import { roleLabelForMember } from "@/server/roles";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { toolDefinitions } from "./tools";

/** A short reply is the point; this caps a runaway one. */
const SMALL_TALK_MAX_TOKENS = 600;

export async function chatWithoutClient(input: {
  user: EffectiveUser;
  question: string;
  where: "channel" | "no_clients";
  /** The thread or the channel's recent messages, wrapped as a <source> (§172): its only memory. */
  slackContext?: string | null;
  /** The asker's timezone as Slack reports it (§174). */
  timeZone?: string | null;
}): Promise<{ text: string; model: string; ok: boolean }> {
  // The optional hard stop on the AI budget (§357): small talk is a model call too.
  const { budgetStopReason } = await import("./budget");
  const stopped = await budgetStopReason(input.user.workspaceId);
  if (stopped) return { text: stopped, model: ASSISTANT_MODELS.ANTHROPIC.everyday, ok: true };
  const ws = await prisma.workspace.findUnique({
    where: { id: input.user.workspaceId },
    select: { anthropicApiKey: true, openaiApiKey: true, geminiApiKey: true, aiProvider: true, platformAiKeysAllowed: true },
  });
  // Anthropic if there's a key, else OpenAI or Gemini (§397).
  const chosen = chooseAssistantProvider(ws);
  if (!chosen) {
    return {
      text: "I'd love to chat, but nobody's given me an AI key yet. An Anthropic, OpenAI or Gemini key goes in Foundry under Settings → Integrations.",
      model: ASSISTANT_MODELS.ANTHROPIC.everyday,
      ok: false,
    };
  }
  const ai = assistantModel(chosen);
  const model = ASSISTANT_MODELS[chosen.provider].everyday;
  const { peopleContext } = await import("./people-context");
  const { listMemories } = await import("./memory");
  const { askerTimeZone } = await import("./time-zone");
  const [people, memories, timeZone] = await Promise.all([peopleContext(input.user), listMemories(input.user), askerTimeZone(input.user, input.timeZone)]);
  const started = Date.now();
  try {
    const res = await ai.step({
      model,
      maxTokens: SMALL_TALK_MAX_TOKENS,
      // The same cached prefix as every question (system prompt, then tools); with
      // toolChoiceNone (tool_choice: none) the tools are there for the cache, never called.
      system: [{ type: "text", text: DISPATCH_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools: toolDefinitions() as ModelTool[],
      toolChoiceNone: true,
      thinking: false,
      effort: "low",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: noClientContext({
                askerName: input.user.name ?? input.user.email,
                roleLabel: await roleLabelForMember(input.user),
                askerTitle: people.askerTitle,
                leadership: people.leadership,
                memories: memories.map((m) => m.text),
                today: nowLine(new Date(), timeZone),
                where: input.where,
              }),
            },
            ...(input.slackContext ? [{ type: "text" as const, text: input.slackContext }] : []),
            { type: "text", text: input.question.trim().slice(0, MAX_QUESTION_CHARS) },
          ],
        },
      ],
    });
    recordAiUsage({
      module: "DISPATCH",
      workspaceId: input.user.workspaceId,
      userId: input.user.id,
      operation: "slack",
      provider: res.provider,
      model: res.model || model,
      usage: res.usage,
      latencyMs: Date.now() - started,
      success: res.stop !== "refusal",
    });
    const text = res.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    return { text: text || "I'm here, but I came up blank on that one. Try me again?", model, ok: Boolean(text) };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    recordAiUsage({
      module: "DISPATCH",
      workspaceId: input.user.workspaceId,
      userId: input.user.id,
      operation: "slack",
      provider: chosen.provider.toLowerCase(),
      model,
      usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      latencyMs: Date.now() - started,
      success: false,
      errorKind: raw.slice(0, 120),
    });
    const words = describeAiError(raw);
    return { text: chosen.provider === "ANTHROPIC" ? words : `${ASSISTANT_PROVIDER_NAMES[chosen.provider]}: ${words}`, model, ok: false };
  }
}
