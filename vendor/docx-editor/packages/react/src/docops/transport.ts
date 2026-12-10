/*
 * Copyright (c) 2026 Casual Office. All rights reserved.
 *
 * Transport abstraction for DocOps LLM calls.
 *
 * The interface only. The three implementations that shipped with the fork all talked to
 * something outside Foundry — Anthropic from the browser, a collab server we do not run, a
 * desktop shell that is not us — and were removed in §249. See the note further down.
 *
 * `drivesLoop === true` means call() drives the complete multi-round conversation internally;
 * otherwise it returns a single LLM round and the panel loops externally.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type ToolExecutor = (toolName: string, args: Record<string, unknown>) => Promise<unknown>;

export interface LlmCallPayload {
  model: string;
  system: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: any;
  max_tokens: number;
  /** API key, for a transport that needs one in the client. A server-side one should not. */
  apiKey?: string;
  // ── collab-loop extras (only used when transport.drivesLoop === true) ──
  /** Executes a tool on behalf of the server and returns the result. */
  toolExecutor?: ToolExecutor;
  /** Called for each text block streamed by the server. */
  onText?: (text: string) => void;
  /** Abort signal — close the WS when aborted. */
  signal?: AbortSignal;
  /**
   * Maximum number of tool-call rounds before the loop is stopped.
   * Defaults to 12 when omitted.
   */
  maxToolRounds?: number;
}

export interface LlmCallResult {
  /** Raw LLM response, or a synthetic `{ok:true}` for loop-driving transports. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  /** HTTP/WS status code. */
  status: number;
  /** Full conversation history after all tool rounds (only set by a `drivesLoop` transport). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updatedHistory?: any[];
  /** True when the loop was stopped because it hit the maxToolRounds cap. */
  capHit?: boolean;
}

export interface DocOpsTransport {
  call(payload: LlmCallPayload): Promise<LlmCallResult>;
  /** True when an API key UI should be shown to the user. */
  readonly requiresApiKey: boolean;
  /**
   * True when the transport drives the full multi-round tool loop internally.
   * The panel must NOT run its own loop for these transports.
   */
  readonly drivesLoop: boolean;
}

// ── No transport ships with this fork ──────────────────────────────────────
//
// ⚠️ Gitwork (§249). Three transports used to live here and all three have gone:
//
//   · `DirectTransport`  — `fetch('https://api.anthropic.com/v1/messages')` STRAIGHT FROM THE
//     BROWSER, with a key the user pasted into a dialog and `localStorage` kept. It was the
//     default in any browser, which is to say in Foundry. That route goes around `ai.generate`,
//     around the per-workspace provider and model settings, and around the AI budget that reads
//     Anthropic's own billing (§159) — so spend through it would be invisible, and a key would be
//     sitting in `localStorage` on a shared machine. Nothing in Foundry ever set
//     `window.__casualFeatures__.docops`, so it was dead code; it was dead code with a hole in it.
//   · `CollabTransport` — a websocket to a collab server Gitwork does not run.
//   · `DesktopTransport` — the Tauri desktop shell, which is not us either.
//
// The INTERFACE stays, deliberately. If DocOps is ever wanted in Foundry, the right shape is a
// transport that posts to a Foundry route and comes out through `ai.generate`, with the model
// resolved from workspace settings and the spend on the budget — then pass it as the panel's
// `transport` prop. The panel takes one; it just no longer invents one.

/**
 * There is no default transport any more: the caller supplies one, or DocOps does not run.
 *
 * ⚠️ Returns `null`. It THREW for a few hours after §249, and that broke Press in production
 * (§250). The reasoning in the first version — "throw so the failure names itself at the call
 * site rather than surfacing later as an empty panel" — was written without reading the call
 * sites. `DocxEditor` calls this unconditionally in an effect on mount, purely to decide whether
 * to light up an AI button; a throw there escapes the effect and takes the whole editor down
 * with it. A missing optional feature must never be able to do that.
 *
 * `null` means "no AI in this build". Every caller treats it as that and carries on.
 */
export function createDocOpsTransport(_opts?: {
  collabWsUrl?: string;
  room?: string;
}): DocOpsTransport | null {
  return null;
}
