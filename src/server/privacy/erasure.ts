/**
 * "Erase this person" (CLAUDE.md §425): a platform admin carries out a deletion request.
 *
 * Deliberately conservative. Foundry is the CONTROLLER of a person's account and the PROCESSOR of
 * the work their business keeps in Foundry (docs/legal/privacy-notice.md). So this removes the
 * account and everything that is the person's own, and leaves what belongs to a business alone:
 *
 * Removed:
 *   - every workspace membership (which also ends their access at once: requireAuthedUser checks
 *     an active membership live on every request);
 *   - phone and browser push registrations, MCP sign-in codes, tokens and connections, password
 *     reset links, unused sign-up links for their email;
 *   - their notifications, notification settings, and their private My work items, lists and
 *     commitments (private to them, never a business record).
 * Anonymised on the User row, which is kept so the business's records still point somewhere:
 *   - email → erased-<id>@erased.invalid, name → "Former user", photo removed, password removed,
 *     Google tokens removed, platform admin removed. Anything the business shows by author id
 *     (task comments, documents they own, audit entries) then reads "Former user".
 * Left alone, because a business owns it and answers for it as controller:
 *   - tasks, comments, documents, meetings and every other record in a business's workspace,
 *     including a Staff (HR) record about them, and any name typed as text into a record.
 *   - the PrivacyRequest itself, which keeps the email it was made from, as the record that the
 *     request was answered (UK GDPR Article 5(2), accountability).
 *
 * Refused (src/server/privacy/erasure-rules.ts): a platform admin, anyone in Gitwork's workspace,
 * the only Super Admin of a business, an account already erased.
 */

import { prisma } from "@/lib/prisma";
import { isPlatformAdminRecord } from "@/server/platform/admin";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { auditPrivacy, PrivacyRequestError } from "@/server/privacy/requests";
import { ERASED_NAME, erasedEmailFor, planErasure, type ErasureCandidate } from "@/server/privacy/erasure-rules";

async function loadCandidate(userId: string): Promise<ErasureCandidate | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      isPlatformAdmin: true,
      // includes-archived: erasure must see every membership, archived ones too.
      memberships: { select: { role: true, archivedAt: true, workspaceId: true, workspace: { select: { name: true, slug: true } } } },
    },
  });
  if (!user) return null;
  const memberships = await Promise.all(
    user.memberships.map(async (m) => ({
      workspaceName: m.workspace.name,
      workspaceSlug: m.workspace.slug,
      role: m.role,
      archived: m.archivedAt !== null,
      activeSuperAdmins: await prisma.workspaceMember.count({ where: { workspaceId: m.workspaceId, role: "SUPER_ADMIN", ...ACTIVE_MEMBER } }),
    })),
  );
  return { email: user.email, isPlatformAdmin: isPlatformAdminRecord(user), memberships };
}

export interface ErasureResult {
  userId: string;
  membershipsRemoved: number;
  rowsRemoved: number;
}

export async function erasePersonForRequest(requestId: string, actorId: string, now: Date = new Date()): Promise<ErasureResult> {
  const request = await prisma.privacyRequest.findUnique({ where: { id: requestId }, select: { id: true, kind: true, userId: true, email: true, workspaceId: true } });
  if (!request) throw new PrivacyRequestError("Request not found", 404);
  if (request.kind !== "DELETE") throw new PrivacyRequestError("Only a deletion request can erase someone.");
  const userId =
    request.userId ?? (await prisma.user.findUnique({ where: { email: request.email }, select: { id: true } }))?.id ?? null;
  if (!userId) throw new PrivacyRequestError("There is no account for this request.", 409);
  if (userId === actorId) throw new PrivacyRequestError("You can't erase your own account.", 409);

  const plan = planErasure(await loadCandidate(userId));
  if (!plan.ok) throw new PrivacyRequestError(plan.reason, 409);

  const email = (await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? request.email;
  const results = await prisma.$transaction([
    prisma.workspaceMember.deleteMany({ where: { userId } }),
    prisma.deviceToken.deleteMany({ where: { userId } }),
    prisma.webPushSubscription.deleteMany({ where: { userId } }),
    prisma.oAuthAuthCode.deleteMany({ where: { userId } }),
    prisma.oAuthToken.deleteMany({ where: { userId } }),
    prisma.mcpConnection.deleteMany({ where: { userId } }),
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.webSessionCode.deleteMany({ where: { userId } }),
    prisma.notification.deleteMany({ where: { userId } }),
    prisma.notificationPreference.deleteMany({ where: { userId } }),
    prisma.myWorkItem.deleteMany({ where: { userId } }),
    prisma.myWorkList.deleteMany({ where: { userId } }),
    prisma.commitment.deleteMany({ where: { userId } }),
    prisma.signupVerification.deleteMany({ where: { email } }),
    prisma.user.update({
      where: { id: userId },
      data: {
        email: erasedEmailFor(userId),
        name: ERASED_NAME,
        avatarUrl: null,
        avatarImage: null,
        avatarPosition: null,
        passwordHash: null,
        googleOAuthRefreshToken: null,
        googleOAuthEmail: null,
        googleBusinessRefreshToken: null,
        googleBusinessEmail: null,
        googleBusinessScopes: [],
        googleBusinessConnectedAt: null,
        isPlatformAdmin: false,
      },
      select: { id: true },
    }),
    prisma.privacyRequest.update({
      where: { id: requestId },
      data: {
        status: "DONE",
        closedAt: now,
        handledById: actorId,
        resolution: `Account erased on ${now.toISOString().slice(0, 10)}: memberships removed, sign-in details, tokens and private items deleted, name and email anonymised. Records owned by a business were left with that business.`,
      },
      select: { id: true },
    }),
  ]);
  const counts = results.slice(0, 13).map((r) => (r as { count: number }).count);
  const result: ErasureResult = { userId, membershipsRemoved: counts[0], rowsRemoved: counts.reduce((a, b) => a + b, 0) };
  // No email or name in the audit entry: the point was to remove them.
  await auditPrivacy({ workspaceId: request.workspaceId, actorId, action: "platform.privacy.erased", requestId, after: { ...result } });
  return result;
}
