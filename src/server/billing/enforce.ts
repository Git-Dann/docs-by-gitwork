/**
 * The billing write gate (CLAUDE.md §272). Called by requireAuthedUser once it knows the
 * caller's workspace, with the billing state that was read alongside the membership, so it
 * costs no extra query and is always current (no cache to go stale).
 *
 * ⚠️ A COMPLIMENTARY workspace returns on the first line. That is Gitwork and every
 * workspace that existed before billing: nothing below can ever refuse them.
 */

import { billingAccess, isBlockedWrite, readOnlyMessage, type BillingStatus } from "@/lib/billing-rules";
import { billingConfigured } from "@/server/billing/config";

/** 402: the workspace is read-only until it pays. `fromError` maps the status. */
export class PaymentRequiredError extends Error {
  status = 402;
  constructor(message: string) {
    super(message);
    this.name = "PaymentRequiredError";
  }
}

export interface WorkspaceBillingState {
  billingStatus?: BillingStatus | string | null;
  trialEndsAt?: Date | string | null;
  pastDueSince?: Date | string | null;
}

function pathOf(req: Request): string | null {
  try {
    return new URL(req.url).pathname;
  } catch {
    return null;
  }
}

/**
 * Throws PaymentRequiredError when `req` is a write and the workspace is read-only.
 * `forApp`: the caller is the iOS app, whose message must not point at billing (App Store 3.1.1).
 */
export function assertBillingAllowsRequest(
  req: Request,
  workspace: WorkspaceBillingState | null | undefined,
  forApp: boolean,
  now: Date = new Date(),
): void {
  const status = workspace?.billingStatus;
  if (!status || status === "COMPLIMENTARY" || status === "ACTIVE") return;
  // Nobody can pay while billing is off, so nobody is made read-only either.
  if (!billingConfigured()) return;
  const path = pathOf(req);
  if (!path || !isBlockedWrite(req.method, path)) return;
  const access = billingAccess({ status, trialEndsAt: workspace?.trialEndsAt, pastDueSince: workspace?.pastDueSince }, now);
  if (access.access === "full") return;
  throw new PaymentRequiredError(readOnlyMessage(access, forApp));
}
