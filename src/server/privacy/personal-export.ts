/**
 * "Download my data" (CLAUDE.md §425): one JSON file of the signed-in person's own personal data,
 * so they can exercise the right of access and portability (UK/EU GDPR Articles 15 and 20, CCPA
 * right to know) without waiting for anyone.
 *
 * Only what is THEIRS: their account, memberships, settings, devices and sign-ins, and the things
 * they wrote or own (comments, team messages, My work, commitments, notifications they received,
 * their privacy requests, and a list of actions they took from the audit log). A business's own
 * records (its clients, tasks, documents) are the business's to export, from the Platform console.
 *
 * Never a secret: no password hash, no token, no refresh token, no push endpoint keys. Audit
 * entries are listed by action and target only, since their before/after values can hold other
 * people's data.
 */

import { prisma } from "@/lib/prisma";

/** Rows per section. A person with more than this gets the newest, and the file says so. */
export const PERSONAL_EXPORT_LIMIT = 5000;

export interface PersonalExport {
  format: "foundry-personal-data-v1";
  exportedAt: string;
  notes: string[];
  account: Record<string, unknown> | null;
  [section: string]: unknown;
}

export async function buildPersonalExport(userId: string, now: Date = new Date()): Promise<PersonalExport> {
  const take = PERSONAL_EXPORT_LIMIT;
  const newest = { orderBy: { createdAt: "desc" as const }, take };
  const [
    user,
    memberships,
    notificationPreference,
    devices,
    browsers,
    mcpConnections,
    signIns,
    taskComments,
    teamMessages,
    myWorkLists,
    myWorkItems,
    commitments,
    notifications,
    privacyRequests,
    actions,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        avatarPosition: true,
        createdAt: true,
        updatedAt: true,
        passwordHash: true,
        googleOAuthEmail: true,
        googleBusinessEmail: true,
        googleBusinessScopes: true,
        googleBusinessConnectedAt: true,
        termsAcceptedVersion: true,
        termsAcceptedAt: true,
        privacyGpcAt: true,
      },
    }),
    // includes-archived: a person's own export lists every business they have belonged to.
    prisma.workspaceMember.findMany({
      where: { userId },
      select: {
        role: true,
        customRole: true,
        countryCode: true,
        annualLeaveDays: true,
        archivedAt: true,
        createdAt: true,
        workspace: { select: { name: true, slug: true } },
      },
    }),
    prisma.notificationPreference.findUnique({
      where: { userId },
      select: {
        emailEnabled: true,
        pushEnabled: true,
        slackEnabled: true,
        inAppEnabled: true,
        events: true,
        digestCadence: true,
        quietHoursStart: true,
        quietHoursEnd: true,
        timezone: true,
        updatedAt: true,
      },
    }),
    prisma.deviceToken.findMany({ where: { userId }, select: { platform: true, appVersion: true, createdAt: true, lastUsedAt: true } }),
    prisma.webPushSubscription.findMany({ where: { userId }, select: { userAgent: true, createdAt: true, lastUsedAt: true } }),
    prisma.mcpConnection.findMany({ where: { userId }, select: { label: true, connectedAt: true, lastUsedAt: true, revokedAt: true } }),
    prisma.oAuthToken.findMany({ where: { userId }, select: { type: true, scope: true, createdAt: true, expiresAt: true, revokedAt: true, lastUsedAt: true }, ...newest }),
    prisma.taskComment.findMany({ where: { authorId: userId }, select: { id: true, taskId: true, body: true, createdAt: true }, ...newest }),
    prisma.teamMessage.findMany({ where: { authorId: userId }, select: { id: true, subject: true, body: true, createdAt: true }, ...newest }),
    prisma.myWorkList.findMany({ where: { userId }, select: { id: true, name: true, createdAt: true } }),
    prisma.myWorkItem.findMany({
      where: { userId },
      select: { id: true, listId: true, title: true, note: true, dueDate: true, status: true, completedAt: true, createdAt: true },
      ...newest,
    }),
    prisma.commitment.findMany({
      where: { userId },
      select: { id: true, title: true, notes: true, dueAt: true, state: true, source: true, counterpart: true, createdAt: true },
      ...newest,
    }),
    prisma.notification.findMany({ where: { userId }, select: { title: true, body: true, read: true, createdAt: true }, ...newest }),
    prisma.privacyRequest.findMany({
      where: { userId },
      select: { kind: true, source: true, status: true, dueAt: true, resolution: true, createdAt: true, closedAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.auditLog.findMany({ where: { actorId: userId }, select: { action: true, target: true, createdAt: true }, ...newest }),
  ]);

  const sections = { memberships, devices, browsers, mcpConnections, signIns, taskComments, teamMessages, myWorkLists, myWorkItems, commitments, notifications, privacyRequests, actions };
  const truncated = Object.entries(sections)
    .filter(([, rows]) => Array.isArray(rows) && rows.length >= take)
    .map(([name]) => name);

  let account: Record<string, unknown> | null = null;
  if (user) {
    const { passwordHash, ...rest } = user;
    account = { ...rest, signsInWithPassword: Boolean(passwordHash) };
  }

  return {
    format: "foundry-personal-data-v1",
    exportedAt: now.toISOString(),
    notes: [
      "Your own personal data held by Foundry. Records that belong to a business you work with (its clients, tasks and documents) are that business's to give you; ask them.",
      "Passwords, sign-in tokens and keys are never included.",
      "Actions are listed from the audit log by what was done and to what, without the values, which can include other people's data.",
      ...(truncated.length ? [`Only the newest ${take} rows are included for: ${truncated.join(", ")}. Ask for the rest through the privacy request form.`] : []),
    ],
    account,
    notificationPreference,
    ...sections,
  };
}
