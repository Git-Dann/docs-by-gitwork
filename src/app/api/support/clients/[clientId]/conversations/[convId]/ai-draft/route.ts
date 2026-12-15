import { NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertCan, canGenerateAi, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { recordAiUsage, usageFromAnthropic, usageFromOpenAI } from "@/server/ai-usage";
import { DEFAULT_MODELS } from "@/server/ai-provider";
import { aiKeyFor } from "@/server/ai-keys";
import { readSecret } from "@/server/stored-secret";
import { requireSupportClient, requireSupportRow } from "@/server/support-scope";
import { assertAiBudget } from "@/server/ai-budget-gate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ clientId: string; convId: string }> },
) {
  try {
    const effectiveUser = await getEffectiveUserOrNull(req);
    assertCan(effectiveUser, canGenerateAi, "generate AI support drafts");
    const { clientId, convId } = await params;
    const workspaceId = await requireSupportClient(req, clientId);
    await requireSupportRow("conversation", convId, clientId);

    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const provider = workspace.aiProvider as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";

    let apiKey: string | null;
    let model: string;
    let baseUrl: string | null = null;

    if (provider === "OPENAI") {
      apiKey = aiKeyFor("OPENAI", workspace, "env");
      model = workspace.openaiModel ?? DEFAULT_MODELS.OPENAI;
    } else if (provider === "GEMINI") {
      apiKey = aiKeyFor("GEMINI", workspace, "env");
      model = workspace.geminiModel ?? DEFAULT_MODELS.GEMINI;
      baseUrl = "https://generativelanguage.googleapis.com/v1beta/openai";
    } else if (provider === "LOCAL") {
      apiKey = readSecret(workspace.openaiApiKey) ?? "local";
      model = workspace.localLlmModel ?? DEFAULT_MODELS.LOCAL;
      baseUrl = workspace.localLlmUrl ?? "http://localhost:11434/v1";
    } else {
      apiKey = aiKeyFor("ANTHROPIC", workspace, "env");
      model = workspace.anthropicModel ?? DEFAULT_MODELS.ANTHROPIC;
    }

    if (!apiKey) {
      return apiError(
        "No AI API key configured. Add one in Settings → Integrations.",
        422,
      );
    }
    await assertAiBudget(workspace.id); // §376: the AI budget's hard stop (402)

    const conversation = await prisma.supportConversation.findUnique({
      where: { id: convId, clientId },
      include: {
        messages: { orderBy: { createdAt: "asc" } },
        client: { select: { name: true } },
      },
    });

    if (!conversation) return apiError("Conversation not found", 404);

    const threadText = conversation.messages
      .map((m) => `[${m.direction === "outbound" ? "Support" : "Customer"}] ${m.body}`)
      .join("\n\n");

    const systemPrompt = `You are a professional support agent at Gitwork, a UK-based design-and-build digital agency.
You manage client support on Gitwork's behalf.

Tone guidelines:
- Professional and warm, never stiff or corporate
- Direct and concise — no waffle, no filler phrases
- Solutions-focused with clear next steps
- British English spelling

Do NOT open with "I hope this email finds you well" or similar openers.
Sign off as: Gitwork Support

Reply ONLY with the message body — no subject line, no metadata, no preamble.`;

    const userPrompt = `Support conversation — client: ${conversation.client.name}
Subject: ${conversation.subject}
Customer: ${conversation.customerLabel}

--- Thread ---
${threadText || "(No messages yet — write an opening reply.)"}
---

Write a professional reply to the customer's most recent message.`;

    let draft = "";

    if (provider === "ANTHROPIC") {
      const client = new Anthropic({ apiKey });
      const t0 = Date.now();
      const response = await client.messages.create({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      });
      recordAiUsage({
        module: "SUPPORT",
        workspaceId: workspace.id,
        userId: effectiveUser?.id ?? null,
        operation: "aiDraft",
        provider: "ANTHROPIC",
        model,
        usage: usageFromAnthropic(response.usage),
        latencyMs: Date.now() - t0,
      });
      const block = response.content[0];
      draft = block.type === "text" ? block.text : "";
    } else {
      const openai = new OpenAI({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
      const t0 = Date.now();
      const response = await openai.chat.completions.create({
        model,
        max_tokens: 1024,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      });
      recordAiUsage({
        module: "SUPPORT",
        workspaceId: workspace.id,
        userId: effectiveUser?.id ?? null,
        operation: "aiDraft",
        provider,
        model,
        usage: usageFromOpenAI(response.usage),
        latencyMs: Date.now() - t0,
      });
      draft = response.choices[0]?.message?.content ?? "";
    }

    return apiOk({ draft: draft.trim() });
  } catch (error) {
    return fromError(error);
  }
}
