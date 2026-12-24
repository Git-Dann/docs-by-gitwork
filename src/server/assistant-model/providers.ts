/**
 * Which AI the assistants answer with (§397): Dispatch (the panel, Slack, small talk, drafts) and
 * the Foundry OS phone assistant. Pure, so it is tested without a database.
 *
 * Anthropic comes first whenever the business has an Anthropic key, so every business that works
 * today (Gitwork included) answers exactly as before. A business with no Anthropic key uses the
 * provider it chose in Settings → Integrations if that has a key, then OpenAI, then Gemini.
 * Groq and a local model aren't offered: their tool calling isn't good enough to trust with
 * Foundry's tools and the approval rules around them.
 */

import { aiKeyFor, type WorkspaceAiKeys } from "@/server/ai-keys";
import { ASSISTANT_OTHER_MODELS, DISPATCH_MODELS, isShutDown, isSmallModel } from "@/server/ai-provider";

export type AssistantProvider = "ANTHROPIC" | "OPENAI" | "GEMINI";

export const ASSISTANT_PROVIDER_NAMES: Record<AssistantProvider, string> = {
  ANTHROPIC: "Anthropic",
  OPENAI: "OpenAI",
  GEMINI: "Gemini",
};

/**
 * The cheap model most chats use, and the stronger one for code and design (src/lib/dispatch/model.ts).
 * ⚠️ Version-pinned: the ids live in ai-provider.ts (DISPATCH_MODELS, ASSISTANT_OTHER_MODELS).
 */
export const ASSISTANT_MODELS: Record<AssistantProvider, { everyday: string; deep: string }> = {
  ANTHROPIC: DISPATCH_MODELS,
  ...ASSISTANT_OTHER_MODELS,
};

/** The provider a stored chat's model belongs to (a chat keeps its model, §157). */
export function providerOfModel(model: string | null | undefined): AssistantProvider | null {
  const m = (model ?? "").toLowerCase();
  if (m.startsWith("claude-")) return "ANTHROPIC";
  if (m.startsWith("gemini-")) return "GEMINI";
  if (/^(gpt-|chatgpt-|o\d)/.test(m)) return "OPENAI";
  return null;
}

/**
 * The model a stored chat carries on with. It keeps its own (§157) until the provider shuts that
 * model down; then it moves to today's equivalent, rather than failing on every question.
 */
export function chatModel(stored: string, now: Date = new Date()): string {
  const provider = providerOfModel(stored);
  if (!provider || !isShutDown(stored, now)) return stored;
  return ASSISTANT_MODELS[provider][isSmallModel(stored) ? "everyday" : "deep"];
}

export interface AssistantWorkspace extends WorkspaceAiKeys {
  /** The provider chosen in Settings → Integrations, for the business's other AI features. */
  aiProvider?: string | null;
}

export interface ChosenProvider {
  provider: AssistantProvider;
  apiKey: string;
}

const ORDER: AssistantProvider[] = ["ANTHROPIC", "OPENAI", "GEMINI"];

function isAssistantProvider(p: unknown): p is AssistantProvider {
  return typeof p === "string" && (ORDER as string[]).includes(p);
}

/**
 * The provider and key to answer with, or null when the business has none of the three.
 * `only` pins it: a chat that started on one provider carries on there or not at all, because
 * its history is in that provider's shape.
 */
export function chooseAssistantProvider(ws: AssistantWorkspace | null | undefined, only?: AssistantProvider): ChosenProvider | null {
  const keyFor = (p: AssistantProvider) => aiKeyFor(p, ws, "workspace");
  if (only) {
    const apiKey = keyFor(only);
    return apiKey ? { provider: only, apiKey } : null;
  }
  const chosen = isAssistantProvider(ws?.aiProvider) ? ws.aiProvider : null;
  const order = chosen ? ["ANTHROPIC" as const, chosen, ...ORDER] : ORDER;
  for (const provider of order) {
    const apiKey = keyFor(provider);
    if (apiKey) return { provider, apiKey };
  }
  return null;
}

/** What to tell someone when there's no key, in Foundry's words. */
export const NO_ASSISTANT_KEY =
  "needs an AI key in Settings → Integrations: Anthropic, OpenAI or Gemini";

/** A chat started on a provider whose key has since gone. */
export function keyGoneFor(provider: AssistantProvider): string {
  return `This chat was started on ${ASSISTANT_PROVIDER_NAMES[provider]}, and there's no ${ASSISTANT_PROVIDER_NAMES[provider]} key now. Start a new chat (the pencil, top right) and I'll answer with the key you have.`;
}
