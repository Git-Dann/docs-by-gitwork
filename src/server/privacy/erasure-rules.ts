/**
 * Who "Erase this person" may erase, and what an erased account looks like (CLAUDE.md §425).
 * Pure, so every refusal is tested. The database side is src/server/privacy/erasure.ts.
 */

import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";

/** An erased account's email: unique (the id is in it), and never deliverable (.invalid, RFC 2606). */
export const ERASED_EMAIL_DOMAIN = "erased.invalid";
export const ERASED_NAME = "Former user";

export function erasedEmailFor(userId: string): string {
  return `erased-${userId}@${ERASED_EMAIL_DOMAIN}`;
}

export function isErasedEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.toLowerCase().endsWith(`@${ERASED_EMAIL_DOMAIN}`));
}

export interface ErasureCandidate {
  email: string;
  isPlatformAdmin: boolean;
  memberships: {
    workspaceName: string;
    workspaceSlug: string;
    role: string;
    archived: boolean;
    /** Active Super Admins in that business, this person included. */
    activeSuperAdmins: number;
  }[];
}

export type ErasurePlan = { ok: true } | { ok: false; reason: string };

export function planErasure(person: ErasureCandidate | null): ErasurePlan {
  if (!person) return { ok: false, reason: "There is no account for this request." };
  if (isErasedEmail(person.email)) return { ok: false, reason: "This account has already been erased." };
  if (person.isPlatformAdmin) return { ok: false, reason: "A platform admin can't be erased here. Remove their platform access first." };
  if (person.memberships.some((m) => m.workspaceSlug === HOME_WORKSPACE_SLUG)) {
    return { ok: false, reason: "This person is part of Gitwork. Gitwork's own staff records are handled through HR, not here." };
  }
  const soleOwner = person.memberships.find((m) => !m.archived && m.role === "SUPER_ADMIN" && m.activeSuperAdmins <= 1);
  if (soleOwner) {
    return {
      ok: false,
      reason: `They are the only Super Admin of ${soleOwner.workspaceName}. Make someone else a Super Admin there, or delete the business, first.`,
    };
  }
  return { ok: true };
}
