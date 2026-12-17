/**
 * Every AI call checks the AI budget's hard stop (§376). Source-text guard, the house pattern.
 *
 * A file "makes an AI call" when it imports a provider SDK as a value (Anthropic, OpenAI,
 * Google), constructs a client, or fetches a model endpoint directly. Each one must reference the
 * gate (`src/server/ai-budget-gate.ts`), or Dispatch's `budgetStopReason`, which asks the gate
 * (checked in budget-hard-stop.test.ts). Every `completeText` caller must pass a `usageContext`,
 * because that is how completeText knows whose budget to check.
 *
 * A new AI call that fails here: call `assertAiBudget(workspaceId)` before it (anything a person
 * asked for), `skipForAiBudget` (scheduled work) or `aiBudgetStop` (best-effort extras), or, if
 * it genuinely spends nothing for a business, add it to ALLOWED with the reason.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const SRC = path.resolve(__dirname, "../..");

/** Files that touch an AI SDK or endpoint but are not gated here, and why. */
const ALLOWED: Record<string, string> = {
  // Asked only through askOne / startAnswerRun in src/server/ai-answers.ts, which check the gate.
  "server/ai-answers-engines.ts": "delegate:server/ai-answers.ts",
  // Lists the models a key can use (Settings → Integrations); spends no tokens.
  "app/api/settings/models/route.ts": "no spend",
  // Reads the providers' billing and cost reports with an Admin key; spends no tokens.
  "server/ai-cost.ts": "no spend",
  // Handbook and Starters prose that shows completeText in example code; not calls.
  "server/handbook-catalog.ts": "prose",
  "server/handbook-bodies.ts": "prose",
  "server/starters-catalog.ts": "prose",
  // The assistants' AI on each provider (§397). Only ever called by Dispatch (runTurn, drafts and
  // small talk, which ask budgetStopReason) and the phone (aiBudgetStop in os/assistant.ts).
  "server/assistant-model/anthropic.ts": "delegate:server/dispatch/assistant/loop.ts",
  "server/assistant-model/openai-compat.ts": "delegate:server/os/assistant.ts",
  // Defines completeText, which checks the gate itself (asserted below).
  "server/ai-provider.ts": "self",
};

const SDK_VALUE_IMPORT = /^import (?!type\b)[^;]*from ["'](?:@anthropic-ai\/sdk|openai|@google\/generative-ai|@google\/genai)["']/m;
const SDK_DYNAMIC_IMPORT = /import\(\s*["'](?:@anthropic-ai\/sdk|openai|@google\/generative-ai|@google\/genai)["']\s*\)/;
const CLIENT = /\bnew (?:Anthropic|OpenAI|OpenAIClient|GoogleGenerativeAI|GoogleGenAI)\(/;
const ENDPOINT =
  /https:\/\/(?:api\.anthropic\.com\/v1\/messages|api\.openai\.com\/v1\/(?:chat|embeddings|responses|completions)|generativelanguage\.googleapis\.com\/[^"'`]*:generateContent|api\.perplexity\.ai\/chat|api\.groq\.com\/openai\/v1\/chat)/;
const COMPLETE_TEXT_CALL = /\bcompleteText\(/;
const GATE = /ai-budget-gate|budgetStopReason\(/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

const files = walk(SRC).map((full) => ({ rel: path.relative(SRC, full).split(path.sep).join("/"), text: readFileSync(full, "utf8") }));
// Pulse's checks hold regexes that look for AI SDKs in the sites they scan; they call nothing.
const scanned = files.filter((f) => !f.rel.startsWith("server/pulse-checks/") && !f.rel.startsWith("server/pulse-agents/secret-scanner"));

describe("every AI call checks the AI budget's hard stop (§376)", () => {
  const aiFiles = scanned.filter((f) => SDK_VALUE_IMPORT.test(f.text) || SDK_DYNAMIC_IMPORT.test(f.text) || CLIENT.test(f.text) || ENDPOINT.test(f.text));

  it("finds the AI callers (the scan itself works)", () => {
    expect(aiFiles.length).toBeGreaterThan(15);
    expect(aiFiles.map((f) => f.rel)).toContain("server/pulse-ai.ts");
  });

  it("each file that makes an AI call references the gate, or is allowed with a reason", () => {
    const missing = aiFiles.filter((f) => !ALLOWED[f.rel] && !GATE.test(f.text)).map((f) => f.rel);
    expect(missing, `AI calls with no budget check:\n${missing.join("\n")}`).toEqual([]);
  });

  it("each completeText caller passes a usageContext, so the budget is checked for its business", () => {
    const callers = scanned.filter((f) => COMPLETE_TEXT_CALL.test(f.text) && !ALLOWED[f.rel]);
    expect(callers.length).toBeGreaterThan(10);
    const missing = callers.filter((f) => !/usageContext/.test(f.text) && !GATE.test(f.text)).map((f) => f.rel);
    expect(missing, `completeText with no usageContext:\n${missing.join("\n")}`).toEqual([]);
  });

  it("completeText itself checks the gate for the workspace in its usageContext", () => {
    const src = readFileSync(path.join(SRC, "server/ai-provider.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function completeText"));
    expect(fn).toMatch(/if \(usageContext\?\.workspaceId\) \{[\s\S]{0,120}assertAiBudget\(usageContext\.workspaceId\)/);
  });

  it("a delegate that is allowed really does check the gate", () => {
    for (const [file, reason] of Object.entries(ALLOWED)) {
      if (!reason.startsWith("delegate:")) continue;
      const target = reason.slice("delegate:".length);
      expect(readFileSync(path.join(SRC, target), "utf8"), `${file} → ${target}`).toMatch(GATE);
    }
  });

  it("the allow-list names only files that exist", () => {
    const known = new Set(files.map((f) => f.rel));
    for (const file of Object.keys(ALLOWED)) expect(known.has(file), file).toBe(true);
  });
});
