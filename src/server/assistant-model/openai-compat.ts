/**
 * The assistants on OpenAI and Gemini (§397), through the OpenAI-compatible Chat Completions API
 * that both offer.
 *
 * Foundry keeps every chat in Anthropic's message shape (text, image, tool_use and tool_result
 * blocks), so stored chats, Slack, the purge and Tune Dispatch read one format whatever answered.
 * This file translates that shape to Chat Completions on the way out and the reply back into it on
 * the way in. Thinking blocks are Anthropic's own and never reach another provider.
 *
 * Two things to know:
 *   - A tool result can't carry a picture in Chat Completions, so a result's pictures follow the
 *     tool messages as a user message.
 *   - Gemini 3 returns a "thought signature" with each tool call and refuses the next request
 *     without it. It is kept on the stored tool_use block (provider_extra) and sent back as it came.
 */

import OpenAI from "openai";
import type Anthropic from "@anthropic-ai/sdk";
import { usageFromOpenAI } from "@/server/ai-usage";
import type { ModelTool, StepArgs, StepResult } from "./types";

type Block = Anthropic.Beta.BetaContentBlockParam;
type Param = Anthropic.Beta.BetaMessageParam;
type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type ChatTool = OpenAI.Chat.Completions.ChatCompletionTool;
type UserPart = OpenAI.Chat.Completions.ChatCompletionContentPart;

export type Flavour = "openai" | "gemini";

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";

/**
 * Reasoning models count their thinking inside the output cap, so they get room for it on top of
 * the answer's own cap (Dispatch's answers are kept short by instruction, not by truncation).
 */
export const REASONING_HEADROOM = 3000;

// ── Out: Anthropic shape → Chat Completions ──────────────────────────────────

function imagePart(source: unknown): UserPart | null {
  const s = source as { type?: string; media_type?: string; data?: string; url?: string } | undefined;
  if (s?.type === "base64" && s.media_type && s.data) return { type: "image_url", image_url: { url: `data:${s.media_type};base64,${s.data}` } };
  if (s?.type === "url" && s.url) return { type: "image_url", image_url: { url: s.url } };
  return null;
}

/**
 * A PDF (Anthropic's document block) as Chat Completions' file part. OpenAI takes PDFs this way;
 * Dispatch's library reads scans with it (§490). Gemini's files go through its own API instead.
 */
function documentPart(source: unknown): UserPart | null {
  const s = source as { type?: string; media_type?: string; data?: string } | undefined;
  if (s?.type !== "base64" || s.media_type !== "application/pdf" || !s.data) return null;
  return { type: "file", file: { filename: "document.pdf", file_data: `data:application/pdf;base64,${s.data}` } };
}

function resultText(block: { content?: unknown; is_error?: boolean }): { text: string; images: UserPart[] } {
  const images: UserPart[] = [];
  let text = "";
  if (typeof block.content === "string") text = block.content;
  else if (Array.isArray(block.content)) {
    const parts: string[] = [];
    for (const c of block.content as { type?: string; text?: string; source?: unknown }[]) {
      if (c.type === "text" && typeof c.text === "string") parts.push(c.text);
      else if (c.type === "image") {
        const img = imagePart(c.source);
        if (img) images.push(img);
      }
    }
    text = parts.join("\n");
  }
  if (block.is_error) text = `Error: ${text}`;
  return { text: text || "(no output)", images };
}

/** The whole conversation as Chat Completions messages, system first. */
export function toChatMessages(system: { type?: string; text: string }[], messages: Param[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  const systemText = system.map((b) => b.text).filter(Boolean).join("\n\n");
  if (systemText) out.push({ role: "system", content: systemText });

  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push(m.role === "user" ? { role: "user", content: m.content } : { role: "assistant", content: m.content });
      continue;
    }
    const blocks = m.content as Block[];
    if (m.role === "assistant") {
      const text = blocks
        .filter((b): b is Anthropic.Beta.BetaTextBlockParam => b.type === "text")
        .map((b) => b.text)
        .join("");
      const calls = blocks
        .filter((b): b is Anthropic.Beta.BetaToolUseBlockParam => b.type === "tool_use")
        .map((b) => {
          const extra = (b as { provider_extra?: unknown }).provider_extra;
          return {
            id: b.id,
            type: "function" as const,
            function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
            ...(extra ? { extra_content: extra } : {}),
          };
        });
      out.push({ role: "assistant", content: text || (calls.length ? null : ""), ...(calls.length ? { tool_calls: calls } : {}) } as ChatMessage);
      continue;
    }
    // A user turn: tool results first (they must follow the assistant's calls directly), then
    // whatever the person or Foundry added, with any pictures a result carried.
    const parts: UserPart[] = [];
    const resultImages: UserPart[] = [];
    for (const b of blocks) {
      if (b.type === "tool_result") {
        const { text, images } = resultText(b as { content?: unknown; is_error?: boolean });
        out.push({ role: "tool", tool_call_id: b.tool_use_id, content: text });
        resultImages.push(...images);
      } else if (b.type === "text") {
        parts.push({ type: "text", text: b.text });
      } else if (b.type === "image") {
        const img = imagePart(b.source);
        if (img) parts.push(img);
      } else if (b.type === "document") {
        const doc = documentPart(b.source);
        if (doc) parts.push(doc);
      }
    }
    if (resultImages.length) parts.unshift({ type: "text", text: "The pictures from the lookup above:" }, ...resultImages);
    if (parts.length) out.push({ role: "user", content: parts });
  }
  return out;
}

const GEMINI_KEYS = new Set(["type", "description", "enum", "properties", "required", "items", "minimum", "maximum", "minItems", "maxItems", "nullable", "anyOf", "format"]);

/**
 * A JSON schema Gemini will take. Its function declarations accept a subset of JSON Schema and
 * reject the whole request over one unknown keyword, so anything outside that subset is dropped:
 * it only ever narrowed what the model may send, and the tool checks its input itself.
 */
export function geminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return { type: "string" };
  const s = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (!GEMINI_KEYS.has(k)) continue;
    if (k === "properties" && v && typeof v === "object") {
      out.properties = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([name, p]) => [name, geminiSchema(p)]));
    } else if (k === "items") out.items = geminiSchema(v);
    else if (k === "anyOf" && Array.isArray(v)) out.anyOf = v.map(geminiSchema);
    else out[k] = v;
  }
  if ("const" in s && !out.enum) out.enum = [s.const];
  if (Array.isArray(out.type)) {
    const types = (out.type as unknown[]).filter((t) => t !== "null");
    if (types.length < (out.type as unknown[]).length) out.nullable = true;
    out.type = types[0] ?? "string";
  }
  if (!out.type && !out.anyOf) out.type = out.properties ? "object" : out.items ? "array" : "string";
  // Gemini's enums are strings only.
  if (out.enum && (out.type !== "string" || !(out.enum as unknown[]).every((e) => typeof e === "string"))) delete out.enum;
  if (out.format && !(out.type === "string" && (out.format === "date-time" || out.format === "enum"))) delete out.format;
  if (Array.isArray(out.required) && out.properties) {
    out.required = (out.required as string[]).filter((r) => r in (out.properties as object));
  }
  return out;
}

export function toChatTools(tools: ModelTool[], flavour: Flavour): ChatTool[] {
  return tools.map((t) => {
    let parameters: Record<string, unknown> | undefined;
    if (flavour === "gemini") {
      const g = geminiSchema(t.input_schema);
      // Gemini refuses an object with no properties; a tool that takes nothing declares none.
      parameters = g.properties && Object.keys(g.properties as object).length ? g : undefined;
    } else {
      const { $schema: _drop, ...rest } = t.input_schema;
      void _drop;
      parameters = rest;
    }
    return { type: "function" as const, function: { name: t.name, description: t.description, ...(parameters ? { parameters } : {}) } };
  });
}

// ── In: Chat Completions reply → Anthropic shape ─────────────────────────────

export interface CallParts {
  id?: string;
  name: string;
  arguments: string;
  extra?: unknown;
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : { value: v };
  } catch {
    // Handed to the tool, whose own check refuses the unknown key and says so, so the model can
    // try again with valid arguments.
    return { _unreadable: raw.slice(0, 2000) };
  }
}

/** The reply as stored blocks, and why it stopped. */
export function toBlocks(text: string, calls: CallParts[], finish: string | null | undefined, refusal?: string | null): Pick<StepResult, "content" | "stop"> {
  const content: Block[] = [];
  if (refusal) return { content: [{ type: "text", text: refusal }], stop: "refusal" };
  if (text) content.push({ type: "text", text });
  const stamp = Date.now().toString(36);
  calls.forEach((c, i) => {
    if (!c.name) return;
    content.push({
      type: "tool_use",
      // Gemini sometimes sends no id; the tool result only has to match it.
      id: c.id || `call_${stamp}_${i}`,
      name: c.name,
      input: parseArgs(c.arguments),
      ...(c.extra ? { provider_extra: c.extra } : {}),
    } as Block);
  });
  const hasCalls = content.some((b) => b.type === "tool_use");
  // Gemini can end on "stop" with calls in hand; the calls are what matter.
  const stop: StepResult["stop"] = hasCalls ? "tool_use" : finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : "end";
  if (!content.length) content.push({ type: "text", text: "" });
  return { content, stop };
}

// ── The call ─────────────────────────────────────────────────────────────────

/**
 * Reasoning effort, only where the model takes it (sending it to gpt-4o is an error). OpenAI's
 * newer models take tools on Chat Completions only with reasoning off, so with tools it's "none".
 */
export function reasoningEffort(flavour: Flavour, model: string, args: Pick<StepArgs, "thinking" | "effort">, hasTools = false): "none" | "low" | "medium" | null {
  const m = model.toLowerCase();
  const reasons = flavour === "openai" ? /^(gpt-[5-9]|o\d)/.test(m) : /^gemini-(2\.5|[3-9])|-latest$/.test(m);
  if (!reasons) return null;
  if (hasTools && /^gpt-(5\.[6-9]|[6-9])/.test(m)) return "none";
  return args.thinking && args.effort === "medium" ? "medium" : "low";
}

export async function openAiCompatStep(flavour: Flavour, apiKey: string, args: StepArgs): Promise<StepResult> {
  const client = new OpenAI({ apiKey, maxRetries: 2, ...(args.timeoutMs ? { timeout: args.timeoutMs } : {}), ...(flavour === "gemini" ? { baseURL: GEMINI_BASE_URL } : {}) });
  const effort = reasoningEffort(flavour, args.model, args, args.tools.length > 0);
  const cap = args.maxTokens + (effort && effort !== "none" ? REASONING_HEADROOM : 0);
  const body = {
    model: args.model,
    messages: toChatMessages(args.system, args.messages),
    ...(args.tools.length ? { tools: toChatTools(args.tools, flavour), ...(args.toolChoiceNone ? { tool_choice: "none" as const } : {}) } : {}),
    // OpenAI's reasoning models refuse max_tokens; Gemini's compatibility layer takes max_tokens.
    ...(flavour === "openai" ? { max_completion_tokens: cap } : { max_tokens: cap }),
    ...(effort ? { reasoning_effort: effort } : {}),
  };
  const provider = flavour;

  if (!args.onText) {
    const res = await client.chat.completions.create(body as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming);
    const choice = res.choices[0];
    const msg = choice?.message;
    const calls: CallParts[] = (msg?.tool_calls ?? [])
      .filter((c): c is OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall => c.type === "function")
      .map((c) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments, extra: (c as { extra_content?: unknown }).extra_content }));
    return { ...toBlocks(msg?.content ?? "", calls, choice?.finish_reason, msg?.refusal), usage: usageFromOpenAI(res.usage), model: res.model || args.model, provider };
  }

  const stream = await client.chat.completions.create({ ...body, stream: true, stream_options: { include_usage: true } } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming);
  let text = "";
  let refusal = "";
  let finish: string | null = null;
  let usage: OpenAI.CompletionUsage | undefined;
  let model = args.model;
  const calls = toolCallCollector();
  for await (const chunk of stream) {
    if (chunk.model) model = chunk.model;
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const d = choice.delta ?? {};
    if (d.content) {
      text += d.content;
      args.onText(d.content);
    }
    if (d.refusal) refusal += d.refusal;
    for (const tc of d.tool_calls ?? []) calls.add(tc);
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  return { ...toBlocks(text, calls.calls(), finish, refusal || null), usage: usageFromOpenAI(usage), model, provider };
}

/** One streamed tool-call delta, as OpenAI or Gemini's compatibility layer sends it. */
export interface ToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

/**
 * Puts streamed tool calls back together (§430). OpenAI numbers each call's pieces with `index`;
 * Gemini can leave `index` out (or repeat it), which used to merge parallel calls into one with
 * glued-together arguments. A piece goes to: its `index`'s call, unless it carries a new id (then
 * a new call); else its id's call (a new id is a new call); else the call before it.
 */
export function toolCallCollector() {
  const slots: Array<CallParts & { index?: number }> = [];
  const byIndex = new Map<number, number>();
  const byId = new Map<string, number>();
  const open = (index: number | undefined) => {
    slots.push({ name: "", arguments: "", ...(index !== undefined ? { index } : {}) });
    return slots.length - 1;
  };
  return {
    add(tc: ToolCallDelta) {
      const index = typeof tc.index === "number" ? tc.index : undefined;
      let at: number | undefined;
      if (tc.id && byId.has(tc.id)) at = byId.get(tc.id);
      else if (index !== undefined && byIndex.has(index)) {
        at = byIndex.get(index)!;
        // The same index under a different id is a second call, not more of the first.
        if (tc.id && slots[at].id && slots[at].id !== tc.id) at = undefined;
      } else if (index === undefined && !tc.id && slots.length) at = slots.length - 1;
      if (at === undefined) at = open(index);
      if (index !== undefined) byIndex.set(index, at);
      const slot = slots[at];
      if (tc.id) {
        slot.id = tc.id;
        byId.set(tc.id, at);
      }
      if (tc.function?.name) slot.name += tc.function.name;
      if (tc.function?.arguments) slot.arguments += tc.function.arguments;
      const extra = (tc as { extra_content?: unknown }).extra_content;
      if (extra) slot.extra = extra;
    },
    /** The calls in the order they were made (by index where every piece had one). */
    calls(): CallParts[] {
      const ordered = slots.every((s) => s.index !== undefined)
        ? [...slots].sort((a, b) => a.index! - b.index!)
        : slots;
      return ordered.map((s) => {
        const { index, ...c } = s;
        void index;
        return c;
      });
    },
  };
}
