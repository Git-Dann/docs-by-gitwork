/**
 * May this business be used right now, and for what? (CLAUDE.md §368.) Pure, so the server's
 * gate (src/server/workspaces/gate.ts), the Platform console and the demo all read one rule.
 *
 * Three answers, checked in this order:
 *
 *   1. Gitwork's own workspace: always usable, for everything. Nothing below can refuse it,
 *      whatever its columns say (a stray `suspendedAt` or billing status included).
 *   2. Suspended by a platform admin: refused for everything, reads included. Its people see
 *      "This business is suspended" and nothing else; only signing out still works.
 *   3. Billing (§272): a lapsed trial, a cancelled subscription or a payment overdue past its
 *      grace period is READ-ONLY. Reads work, so the business can still see its own work and
 *      reach Settings → Billing to pay; writes, AI work and scans are refused (402).
 *
 * Billing only refuses while Stripe is set up (`billingOn`): nobody could pay otherwise. The one
 * exception is a lapsed licence (§422), which a new licence code renews without Stripe, so it is
 * refused whether or not Stripe is set up.
 */

import { billingAccess, readOnlyMessage, type BillingAccess } from "@/lib/billing-rules";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";

/** What the caller is about to do. A "write" is anything that changes data or spends money (AI, scans). */
export type WorkspaceUse = "read" | "write";

export interface WorkspaceGateState {
  slug?: string | null;
  billingStatus?: string | null;
  trialEndsAt?: Date | string | null;
  pastDueSince?: Date | string | null;
  /** LICENSED only (§422). */
  licensedUntil?: Date | string | null;
  suspendedAt?: Date | string | null;
}

export type WorkspaceUsability =
  | { ok: true }
  | { ok: false; reason: "suspended"; status: 403; message: string }
  | { ok: false; reason: "read_only"; status: 402; message: string; access: BillingAccess };

/** What a member of a suspended business is told. Never the platform admin's reason. */
export const SUSPENDED_MESSAGE = "This business is suspended. Contact Foundry support to find out more.";

/** The iOS app never points at billing or support links (App Store 3.1.1). */
export const SUSPENDED_MESSAGE_APP = "This business is suspended. Ask the business owner.";

export function isHomeWorkspaceSlug(slug: string | null | undefined): boolean {
  return slug === HOME_WORKSPACE_SLUG;
}

export function isSuspended(ws: Pick<WorkspaceGateState, "slug" | "suspendedAt"> | null | undefined): boolean {
  return !!ws?.suspendedAt && !isHomeWorkspaceSlug(ws.slug);
}

/**
 * Pure: may `ws` be used for `use`? `forApp` drops every billing and support pointer from the
 * message (App Store 3.1.1). A missing workspace is refused as suspended would be: the caller
 * named a business that does not exist, and the safe answer is no.
 */
export function workspaceUsability(
  ws: WorkspaceGateState | null | undefined,
  use: WorkspaceUse,
  opts: { billingOn: boolean; forApp?: boolean; now?: Date },
): WorkspaceUsability {
  if (!ws) return { ok: false, reason: "suspended", status: 403, message: "This business no longer exists." };
  if (isHomeWorkspaceSlug(ws.slug)) return { ok: true };
  if (ws.suspendedAt) {
    return { ok: false, reason: "suspended", status: 403, message: opts.forApp ? SUSPENDED_MESSAGE_APP : SUSPENDED_MESSAGE };
  }
  if (use === "read") return { ok: true };
  const status = ws.billingStatus;
  if (!status || status === "COMPLIMENTARY" || status === "ACTIVE") return { ok: true };
  if (!opts.billingOn && status !== "LICENSED") return { ok: true };
  const access = billingAccess(
    { status, trialEndsAt: ws.trialEndsAt, pastDueSince: ws.pastDueSince, licensedUntil: ws.licensedUntil },
    opts.now ?? new Date(),
  );
  if (access.access === "full") return { ok: true };
  return { ok: false, reason: "read_only", status: 402, message: readOnlyMessage(access, !!opts.forApp), access };
}

// ─── Suspending a business from the Platform console ─────────────────────────

export class SuspensionInputError extends Error {
  status = 400;
}

export interface SuspensionTarget {
  slug: string;
  isDemo?: boolean;
  suspendedAt: Date | string | null;
}

export interface SuspensionInput {
  suspend: boolean;
  reason?: string | null;
  /** Demo Co is Gitwork's own demo: suspending it has to be meant. */
  confirmDemo?: boolean;
}

export const SUSPENSION_REASON_MAX = 500;

/**
 * Pure: the change a suspend or lift makes, or a SuspensionInputError saying why not.
 * `changed` false means it is already in that state (a second click is a no-op, not an error).
 *
 * Gitwork's workspace is refused outright: it is where every Gitwork user works, this console
 * included, and a suspended Gitwork would lock out the people who could lift it.
 */
export function planSuspension(target: SuspensionTarget, input: SuspensionInput) {
  if (isHomeWorkspaceSlug(target.slug)) {
    throw new SuspensionInputError("Gitwork's own workspace can't be suspended.");
  }
  if (!input.suspend) {
    return { changed: !!target.suspendedAt, suspendedReason: null as string | null };
  }
  const reason = (input.reason ?? "").trim().replace(/\s+/g, " ");
  if (reason.length < 3) throw new SuspensionInputError("Say why, in a few words. Only platform admins see it.");
  if (reason.length > SUSPENSION_REASON_MAX) {
    throw new SuspensionInputError(`Keep the reason under ${SUSPENSION_REASON_MAX} characters.`);
  }
  if (target.isDemo && !input.confirmDemo) {
    throw new SuspensionInputError("This is Demo Co, Gitwork's demo business. Confirm to suspend it.");
  }
  return { changed: !target.suspendedAt, suspendedReason: reason };
}
