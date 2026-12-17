/**
 * The assistants' AI, whichever provider the business has (§397). Callers check the AI budget's
 * hard stop and the workspace gate before calling `step` (Dispatch's runTurn, drafts and small
 * talk through budgetStopReason; the phone through aiBudgetStop).
 */

import { anthropicStep } from "./anthropic";
import { openAiCompatStep } from "./openai-compat";
import type { AssistantProvider, ChosenProvider } from "./providers";
import type { StepArgs, StepResult } from "./types";

export type { StepArgs, StepResult, ModelTool } from "./types";
export * from "./providers";

export interface AssistantModel {
  provider: AssistantProvider;
  step(args: StepArgs): Promise<StepResult>;
}

export function assistantModel(chosen: ChosenProvider): AssistantModel {
  const { provider, apiKey } = chosen;
  return {
    provider,
    step: (args) =>
      provider === "ANTHROPIC"
        ? anthropicStep(apiKey, args)
        : openAiCompatStep(provider === "GEMINI" ? "gemini" : "openai", apiKey, args),
  };
}
