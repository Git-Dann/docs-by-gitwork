/**
 * Recording that someone accepted Foundry's Terms (CLAUDE.md §425).
 *
 * At sign-up the owner ticks "I agree to the Terms and have read the Privacy notice"; the version
 * is stored on them and on the business (src/server/billing/signup.ts). When TERMS_VERSION changes,
 * members of other businesses see a banner asking them to review and accept, which lands here.
 * Gitwork's own staff are never asked.
 */

import { prisma } from "@/lib/prisma";
import { TERMS_VERSION } from "@/lib/legal";
import { recordAuditEntry } from "@/server/audit-log";

export async function acceptCurrentTerms(user: { id: string; workspaceId: string }, now: Date = new Date()): Promise<{ version: string }> {
  await prisma.user.update({
    where: { id: user.id },
    data: { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: now },
    select: { id: true },
  });
  await recordAuditEntry({
    workspaceId: user.workspaceId,
    actorId: user.id,
    action: "legal.terms.accepted",
    target: `user.${user.id}`,
    after: { version: TERMS_VERSION },
  });
  return { version: TERMS_VERSION };
}
