import Anthropic from "@anthropic-ai/sdk";
import type { PersonaInterviewResponse } from "./types";
import type { StudyPersonaDef } from "@/config/study-personas";
import type { AiConfig } from "@/server/pulse-ai";
import { assertAiBudget } from "@/server/ai-budget-gate";
import { askClaude, chatCap, claudeText } from "@/server/ai-call";
import { recordAiUsage, usageFromAnthropic, usageFromOpenAI } from "@/server/ai-usage";

async function callAI(config: AiConfig, system: string, user: string, workspaceId?: string, operation?: string): Promise<string> {
  if (workspaceId) await assertAiBudget(workspaceId); // §376: the AI budget's hard stop
  if (config.provider === "ANTHROPIC") {
    const client = new Anthropic({ apiKey: config.apiKey ?? undefined });
    const t0 = Date.now();
    const msg = await askClaude(client, {
      model: config.model,
      maxTokens: 1024,
      // The persona system prompt is identical across every question + follow-up in a session
      // (15–40 calls) — cache it so the repeated prefix bills at cache-read rates.
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
    });
    if (workspaceId) recordAiUsage({ module: "STUDY", workspaceId, operation, provider: "ANTHROPIC", model: config.model, usage: usageFromAnthropic(msg.usage), latencyMs: Date.now() - t0 });
    if (msg.stop_reason === "refusal") throw new Error("AI request declined (stop_reason: refusal).");
    const text = claudeText(msg);
    if (!text) throw new Error("No text in Anthropic response");
    return text;
  }

  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({
    apiKey: config.apiKey ?? "local",
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
  });
  const t0 = Date.now();
  const completion = await client.chat.completions.create({
    model: config.model,
    ...chatCap(config.provider, config.model, 1024),
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  if (workspaceId) recordAiUsage({ module: "STUDY", workspaceId, operation, provider: "OPENAI", model: config.model, usage: usageFromOpenAI(completion.usage), latencyMs: Date.now() - t0 });
  return completion.choices[0]?.message?.content?.trim() ?? "";
}

function parseJson<T>(raw: string): T {
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/) ?? raw.match(/(\{[\s\S]*\})/);
  const jsonStr = match ? match[1] : raw;
  return JSON.parse(jsonStr.trim()) as T;
}

export async function conductInterview(
  persona: StudyPersonaDef,
  study: { title: string; problemStatement: string; researchGoals: string[] },
  question: string,
  sessionHistory: Array<{ question: string; answer: string }>,
  config: AiConfig,
  workspaceId?: string,
): Promise<PersonaInterviewResponse> {
  const system = `You are ${persona.name}. ${persona.description}

Demographics: ${persona.demographics.age} years old, ${persona.demographics.occupation}, based in ${persona.demographics.location}.
Tech comfort: ${persona.techComfort}.
Communication style: ${persona.communicationStyle}.

Goals:
${persona.goals.map((g) => `- ${g}`).join("\n")}

Pain points:
${persona.painPoints.map((p) => `- ${p}`).join("\n")}

Behavioural traits:
${persona.behaviouralTraits.map((t) => `- ${t}`).join("\n")}

${persona.systemPromptFragment}

You are being interviewed about: "${study.title}"
Problem being researched: ${study.problemStatement}

Stay fully in character. Speak as this person — same vocabulary, tone, and biases.
React as a real user, not a designer or researcher. Be honest and concrete.
Use examples from your daily life when relevant.

Output JSON only:
{
  "spoken": "your natural spoken response (2–5 sentences)",
  "sentiment": "positive" | "neutral" | "negative" | "frustrated" | "confused" | "delighted",
  "painPoints": ["specific pain points raised"],
  "delights": ["specific things that pleased you"],
  "confusionPoints": ["things that confused you"]
}`;

  const historyContext = sessionHistory.length > 0
    ? `\nPrevious exchanges in this session:\n${sessionHistory.map((h) => `Q: ${h.question}\nYou said: ${h.answer}`).join("\n\n")}\n\n`
    : "";

  const user = `${historyContext}Now answer this question as ${persona.name}:
${question}`;

  const raw = await callAI(config, system, user, workspaceId, "persona:interview");
  try {
    return parseJson<PersonaInterviewResponse>(raw);
  } catch {
    // ⚠️ sentiment stays null. Writing "neutral" here is CLAUDE.md §53.5 exactly: the
    // synthesis would then average in a reading nobody took, and the report would say the
    // participant felt neutral when the truth is that we could not read their answer.
    return {
      parseFailed: true,
      spoken: raw.slice(0, 500),
      sentiment: null,
      painPoints: [],
      delights: [],
      confusionPoints: [],
    };
  }
}
