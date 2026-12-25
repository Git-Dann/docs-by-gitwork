import { NextRequest } from "next/server";
import { safeLocalLlmUrl } from "@/server/outbound-url";
import { assertAtLeastAdmin, assertCan, requireAuthedUser } from "@/server/auth/effective-user";
import { isSuperAdmin } from "@/types/auth";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { aiKeyFor } from "@/server/ai-keys";
import { isShutDown } from "@/server/ai-provider";

export const dynamic = "force-dynamic";

export interface ModelOption {
  id: string;
  name: string;
}

async function fetchAnthropicModels(apiKey: string): Promise<ModelOption[]> {
  const res = await fetch("https://api.anthropic.com/v1/models", {
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Anthropic API error ${res.status}`);
  const data = (await res.json()) as { data: { id: string; display_name?: string }[] };
  return (data.data ?? [])
    .filter((m) => m.id.startsWith("claude"))
    .map((m) => ({ id: m.id, name: m.display_name ?? m.id }));
}

async function fetchOpenAIModels(apiKey: string): Promise<ModelOption[]> {
  const res = await fetch("https://api.openai.com/v1/models", {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`OpenAI API error ${res.status}`);
  const data = (await res.json()) as { data: { id: string }[] };
  // By shape, not a list of names: a list needs a new line for every generation. Codex, pro and
  // deep-research models answer only on OpenAI's other API, so choosing one would stop every feature.
  const chat = (id: string) => /^(gpt-\d|o\d)/.test(id) && !/audio|realtime|image|transcribe|tts|search|instruct|codex|-pro\b|deep-research/.test(id) && !isShutDown(id);
  return (data.data ?? [])
    .filter((m) => chat(m.id))
    .sort((a, b) => b.id.localeCompare(a.id))
    .map((m) => ({ id: m.id, name: m.id }));
}

async function fetchGeminiModels(apiKey: string): Promise<ModelOption[]> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
    { signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw new Error(`Gemini API error ${res.status}`);
  const data = (await res.json()) as {
    models: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[];
  };
  return (data.models ?? [])
    .filter(
      (m) =>
        (m.supportedGenerationMethods ?? []).includes("generateContent") &&
        m.name.includes("gemini") &&
        !isShutDown(m.name.replace(/^models\//, "")),
    )
    .map((m) => ({
      id: m.name.replace(/^models\//, ""),
      name: m.displayName ?? m.name.replace(/^models\//, ""),
    }))
    .sort((a, b) => b.id.localeCompare(a.id));
}

async function fetchLocalModels(baseUrl: string, apiKey: string | null): Promise<ModelOption[]> {
  const normalised = baseUrl.replace(/\/+$/, "");
  // Try OpenAI-compatible /v1/models first, then Ollama /api/tags
  const endpoints = [`${normalised}/models`, `${normalised.replace(/\/v1$/, "")}/api/tags`];

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        data?: { id: string }[];
        models?: { name: string }[];
      };
      if (data.data) {
        return (data.data ?? []).map((m) => ({ id: m.id, name: m.id }));
      }
      if (data.models) {
        return (data.models ?? []).map((m) => ({ id: m.name, name: m.name }));
      }
    } catch {
      // try next endpoint
    }
  }
  throw new Error("Could not reach local LLM server");
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    assertAtLeastAdmin(user);
    // And a permission of a page that lists models (§430): Integrations or Agents. Inside a
    // try so a refusal answers 403, not an unhandled 500.
    assertCan(
      user,
      (u) => isSuperAdmin(u.role) || u.permissions.includes("settings.integrations") || u.permissions.includes("settings.agents"),
      "list AI models",
    );
  } catch (error) {
    return fromError(error);
  }
  const provider = request.nextUrl.searchParams.get("provider") as
    | "ANTHROPIC"
    | "OPENAI"
    | "GEMINI"
    | "LOCAL"
    | null;

  if (!provider || !["ANTHROPIC", "OPENAI", "GEMINI", "LOCAL"].includes(provider)) {
    return apiError("provider query param required (ANTHROPIC|OPENAI|GEMINI|LOCAL)", 400);
  }

  try {
    const workspace = await prisma.workspace.findFirst({
      where: { id: await workspaceIdForRequest(request) },
      select: { anthropicApiKey: true, platformAiKeysAllowed: true, openaiApiKey: true, geminiApiKey: true, localLlmUrl: true, localLlmModel: true },
    });

    let models: ModelOption[];

    if (provider === "ANTHROPIC") {
      const key = aiKeyFor("ANTHROPIC", workspace, "env");
      if (!key) return apiError("No Claude API key configured", 400);
      models = await fetchAnthropicModels(key);
    } else if (provider === "OPENAI") {
      const key = aiKeyFor("OPENAI", workspace, "env");
      if (!key) return apiError("No OpenAI API key configured", 400);
      models = await fetchOpenAIModels(key);
    } else if (provider === "GEMINI") {
      const key = aiKeyFor("GEMINI", workspace, "env");
      if (!key) return apiError("No Gemini API key configured", 400);
      models = await fetchGeminiModels(key);
    } else {
      // §353: checked on every call, not only on save, so a hostname re-pointed inside the
      // network after it was saved is refused too.
      const baseUrl = await safeLocalLlmUrl(workspace?.localLlmUrl, await workspaceIdForRequest(request));
      if (!baseUrl) return apiError("The local AI server must be a public address on the internet.", 400);
      models = await fetchLocalModels(baseUrl, null);
    }

    return apiOk({ models });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch models";
    return apiError(message, 502);
  }
}
