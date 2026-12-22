/**
 * The two legal touches the /app layout makes (CLAUDE.md §425), both for businesses other than
 * Gitwork only, so Gitwork sees no change:
 *
 *   - whether to show the "Our Terms have changed" banner (non-blocking; see TERMS_VERSION);
 *   - recording a Global Privacy Control signal on the person's account, once.
 */

import { prisma } from "@/lib/prisma";
import { gpcRequested, needsTermsReview } from "@/lib/legal";
import { isHomeWorkspaceSlug } from "@/lib/workspace-gate";
import { recordGpcSignal } from "@/server/privacy/requests";

export async function shouldShowTermsBanner(userId: string | null, workspaceSlug: string | null | undefined): Promise<boolean> {
  if (!userId || !workspaceSlug || isHomeWorkspaceSlug(workspaceSlug)) return false;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { termsAcceptedVersion: true } });
    if (!user) return false;
    return needsTermsReview({ isGitwork: false, acceptedVersion: user.termsAcceptedVersion });
  } catch {
    // A banner is a nicety: a failed read never breaks the page.
    return false;
  }
}

/** Should this request's GPC signal be recorded? Signed in, in a business other than Gitwork, sending Sec-GPC: 1. */
export function gpcToRecord(
  headers: Pick<Headers, "get">,
  userId: string | null,
  member: { workspaceId: string; workspace: { slug: string } } | null,
): { userId: string; workspaceId: string } | null {
  if (!userId || !member || isHomeWorkspaceSlug(member.workspace.slug)) return null;
  return gpcRequested(headers) ? { userId, workspaceId: member.workspaceId } : null;
}

export { recordGpcSignal };
