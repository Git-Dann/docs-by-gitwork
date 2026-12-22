/**
 * The billing write gate (CLAUDE.md §272). Called by requireAuthedUser once it knows the
 * caller's workspace, with the billing state that was read alongside the membership, so it
 * costs no extra query and is always current (no cache to go stale).
 *
 * Since §368 it is the request form of the shared workspace gate (src/server/workspaces/gate.ts),
 * which also refuses a suspended business, and which the MCP, Slack, Dispatch and the Pulse agent
 * route call too. The rule lives in src/lib/workspace-gate.ts.
 *
 * ⚠️ Gitwork's own workspace, and a COMPLIMENTARY one, are never refused for billing: nothing
 * below can make them read-only.
 */

import { assertRequestUsable, PaymentRequiredError } from "@/server/workspaces/gate";
import type { BillingStatus } from "@/lib/billing-rules";

export { PaymentRequiredError };

export interface WorkspaceBillingState {
  slug?: string | null;
  billingStatus?: BillingStatus | string | null;
  trialEndsAt?: Date | string | null;
  pastDueSince?: Date | string | null;
  licensedUntil?: Date | string | null;
  suspendedAt?: Date | string | null;
}

/**
 * Throws PaymentRequiredError when `req` is a write and the workspace is read-only, or
 * WorkspaceSuspendedError for any request but signing in and out when it is suspended.
 * `forApp`: the caller is the iOS app, whose message must not point at billing (App Store 3.1.1).
 */
export function assertBillingAllowsRequest(
  req: Request,
  workspace: WorkspaceBillingState | null | undefined,
  forApp: boolean,
  now: Date = new Date(),
): void {
  assertRequestUsable(req, workspace, forApp, now);
}
