/**
 * Showing a new business round (CLAUDE.md §274): the facts behind /app/welcome and the HQ
 * card, the sample client, invites from the welcome page and the welcome email.
 *
 * Every write here first asks `requireWelcomeOwner`, which refuses (404) anyone who is not a
 * Super Admin of a business with `onboardingRequired`. Gitwork and every workspace that existed
 * before onboarding have that false, so none of this can touch them.
 */

import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { readSecret } from "@/server/stored-secret";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { createClientRecord } from "@/server/clients";
import { createInvite } from "@/server/team";
import { escapeHtml, sendWorkspaceEmail } from "@/server/email";
import { loadWorkspaceIdentity } from "@/server/workspace-identity";
import { renderWelcomeEmail } from "@/server/welcome-email";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { hasOwnBranding, welcomeSteps, type GettingStartedFacts, type SetupFacts, type WelcomeStep } from "@/lib/getting-started";
import { canOpenWelcome, onboardingEligible, offerWelcome, SAMPLE_PREFIX, WELCOME_PATH } from "@/lib/welcome";
import { workspaceHasModule, resolveWorkspaceModules } from "@/lib/workspace-modules";
import type { RoleId } from "@/types/auth";

export const ONBOARDING_SELECT = {
  slug: true,
  name: true,
  onboardingRequired: true,
  onboardingCompletedAt: true,
  onboardingDismissedAt: true,
  onboardingSampleClientId: true,
  billingStatus: true,
  trialEndsAt: true,
  modulesRestricted: true,
  enabledModules: true,
  disabledModules: true,
} as const;

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

export async function loadOnboardingWorkspace(workspaceId: string) {
  return prisma.workspace.findUnique({ where: { id: workspaceId }, select: ONBOARDING_SELECT });
}

/** The facts the HQ checklist and the welcome page are both built from. */
export async function loadGettingStartedFacts(workspaceId: string, userId: string): Promise<GettingStartedFacts> {
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: {
      slug: true,
      branding: true,
      anthropicApiKey: true,
      openaiApiKey: true,
      geminiApiKey: true,
      slackBotToken: true,
      slackBotTokenEncrypted: true,
    },
  });
  const [otherPeople, pendingInvites, clients, googleConnected, githubConnected] = await Promise.all([
    prisma.workspaceMember.count({ where: { workspaceId, userId: { not: userId }, ...ACTIVE_MEMBER } }),
    prisma.workspaceInvite.count({ where: { workspaceId, status: "PENDING" } }),
    prisma.workspaceClient.count({ where: { workspaceId } }),
    // A business user connects Google on the business client (§273), so either token counts.
    prisma.workspaceMember.count({
      where: {
        workspaceId,
        ...ACTIVE_MEMBER,
        user: { OR: [{ googleBusinessRefreshToken: { not: null } }, { googleOAuthRefreshToken: { not: null } }] },
      },
    }),
    prisma.workspaceConnection.count({ where: { workspaceId, provider: "GITHUB", status: "CONNECTED" } }),
  ]);
  return {
    isHome: ws.slug === HOME_WORKSPACE_SLUG,
    hasLogo: hasOwnBranding(ws.branding),
    otherPeople,
    pendingInvites,
    hasAiKey: Boolean(readSecret(ws.anthropicApiKey) || readSecret(ws.openaiApiKey) || readSecret(ws.geminiApiKey)),
    clients,
    toolsConnected: Boolean(ws.slackBotTokenEncrypted || ws.slackBotToken) || googleConnected > 0 || githubConnected > 0,
  };
}

/** The facts behind HQ's "Getting set up" checklist (§424). */
export async function loadSetupFacts(workspaceId: string, userId: string): Promise<SetupFacts> {
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: {
      slug: true,
      branding: true,
      setupChecklistDismissedAt: true,
      slackBotToken: true,
      slackBotTokenEncrypted: true,
      modulesRestricted: true,
      enabledModules: true,
      disabledModules: true,
    },
  });
  const [otherPeople, pendingInvites, clients, documents, googlePeople] = await Promise.all([
    prisma.workspaceMember.count({ where: { workspaceId, userId: { not: userId }, ...ACTIVE_MEMBER } }),
    prisma.workspaceInvite.count({ where: { workspaceId, status: "PENDING" } }),
    prisma.workspaceClient.count({ where: { workspaceId } }),
    prisma.document.count({ where: { workspaceId } }),
    prisma.workspaceMember.count({
      where: {
        workspaceId,
        ...ACTIVE_MEMBER,
        user: { OR: [{ googleBusinessRefreshToken: { not: null } }, { googleOAuthRefreshToken: { not: null } }] },
      },
    }),
  ]);
  const modules = resolveWorkspaceModules(ws);
  return {
    isHome: ws.slug === HOME_WORKSPACE_SLUG,
    dismissed: Boolean(ws.setupChecklistDismissedAt),
    hasLogo: hasOwnBranding(ws.branding),
    otherPeople,
    pendingInvites,
    slackConnected: Boolean(ws.slackBotTokenEncrypted || ws.slackBotToken),
    googleConnected: googlePeople > 0,
    clients,
    documents,
    hasClientsModule: workspaceHasModule("clients", modules),
    hasDocsModule: workspaceHasModule("proposals", modules),
  };
}

/** Dismiss HQ's "Getting set up" checklist for the whole business. Never Gitwork (404). */
export async function dismissSetupChecklist(user: EffectiveUser): Promise<void> {
  const ws = await prisma.workspace.findUnique({ where: { id: user.workspaceId }, select: { slug: true } });
  if (!ws || ws.slug === HOME_WORKSPACE_SLUG) throw new NotFoundError();
  await prisma.workspace.update({ where: { id: user.workspaceId }, data: { setupChecklistDismissedAt: new Date() } });
}

/** The welcome page's owner, or a 404: Gitwork and pre-existing workspaces never get past it. */
export async function requireWelcomeOwner(user: EffectiveUser) {
  const ws = await loadOnboardingWorkspace(user.workspaceId);
  if (!ws || !canOpenWelcome(ws, user.role)) throw new NotFoundError();
  return ws;
}

export interface WelcomeState {
  businessName: string;
  steps: WelcomeStep[];
  done: number;
  completedAt: string | null;
  dismissedAt: string | null;
  sampleClient: { slug: string; name: string } | null;
  /** The business has Portal, so a client can be added from here. */
  hasClients: boolean;
  trialEndsAt: string | null;
}

export async function welcomeState(user: EffectiveUser): Promise<WelcomeState> {
  const ws = await requireWelcomeOwner(user);
  const facts = await loadGettingStartedFacts(user.workspaceId, user.id);
  const steps = welcomeSteps(facts);
  const done = steps.filter((s) => s.done).length;
  // Every step done finishes it, once, so HQ stops offering it.
  let completedAt = ws.onboardingCompletedAt;
  if (!completedAt && done === steps.length) {
    completedAt = new Date();
    await prisma.workspace.update({ where: { id: user.workspaceId }, data: { onboardingCompletedAt: completedAt } });
  }
  const sample = ws.onboardingSampleClientId
    ? await prisma.workspaceClient.findFirst({
        where: { id: ws.onboardingSampleClientId, workspaceId: user.workspaceId },
        select: { slug: true, name: true },
      })
    : null;
  return {
    businessName: ws.name,
    steps,
    done,
    completedAt: completedAt?.toISOString() ?? null,
    dismissedAt: ws.onboardingDismissedAt?.toISOString() ?? null,
    sampleClient: sample,
    hasClients: workspaceHasModule("clients", resolveWorkspaceModules(ws)),
    trialEndsAt: ws.billingStatus === "TRIALING" && ws.trialEndsAt ? ws.trialEndsAt.toISOString() : null,
  };
}

/** For HQ's card: whether to offer the welcome page, and how far along it is. */
export async function welcomeSummary(user: EffectiveUser): Promise<{ done: number; total: number } | null> {
  const ws = await loadOnboardingWorkspace(user.workspaceId);
  if (!ws || !offerWelcome(ws, user.role)) return null;
  const steps = welcomeSteps(await loadGettingStartedFacts(user.workspaceId, user.id));
  return { done: steps.filter((s) => s.done).length, total: steps.length };
}

export async function settleWelcome(user: EffectiveUser, how: "complete" | "dismiss" | "reopen"): Promise<void> {
  await requireWelcomeOwner(user);
  const data =
    how === "complete"
      ? { onboardingCompletedAt: new Date() }
      : how === "dismiss"
        ? { onboardingDismissedAt: new Date() }
        : { onboardingCompletedAt: null, onboardingDismissedAt: null };
  await prisma.workspace.update({ where: { id: user.workspaceId }, data });
}

/** A clearly labelled sample client with one task, removable from the welcome page. */
export async function addSampleClient(user: EffectiveUser): Promise<{ slug: string; name: string }> {
  const ws = await requireWelcomeOwner(user);
  if (!workspaceHasModule("clients", resolveWorkspaceModules(ws))) throw new NotFoundError();
  if (ws.onboardingSampleClientId) {
    const existing = await prisma.workspaceClient.findFirst({
      where: { id: ws.onboardingSampleClientId, workspaceId: user.workspaceId },
      select: { slug: true, name: true },
    });
    if (existing) return existing;
  }
  let name = `${SAMPLE_PREFIX}Northwind Bakery`;
  for (let n = 2; await prisma.workspaceClient.findFirst({ where: { workspaceId: user.workspaceId, name }, select: { id: true } }); n += 1) {
    name = `${SAMPLE_PREFIX}Northwind Bakery ${n}`;
  }
  const client = await createClientRecord(user.workspaceId, { name });
  await prisma.task.create({
    data: {
      workspaceId: user.workspaceId,
      clientId: client.id,
      createdById: user.id,
      title: `${SAMPLE_PREFIX}Agree the launch date`,
      description:
        "A sample task, so the board has something on it. Drag it between columns, open it, comment on it. Remove the sample client from the welcome page when you're done.",
    },
  });
  await prisma.workspace.update({ where: { id: user.workspaceId }, data: { onboardingSampleClientId: client.id } });
  return { slug: client.slug, name: client.name };
}

/** Remove the sample client and everything on it (its tasks go with it). */
export async function removeSampleClient(user: EffectiveUser): Promise<void> {
  const ws = await requireWelcomeOwner(user);
  const id = ws.onboardingSampleClientId;
  if (id) {
    const client = await prisma.workspaceClient.findFirst({ where: { id, workspaceId: user.workspaceId }, select: { id: true } });
    if (client) {
      await prisma.task.deleteMany({ where: { clientId: client.id, workspaceId: user.workspaceId } });
      await prisma.workspaceClient.delete({ where: { id: client.id } });
      revalidateTag("client-collections", { expire: 0 });
    }
  }
  await prisma.workspace.update({ where: { id: user.workspaceId }, data: { onboardingSampleClientId: null } });
}

/** Invite someone by email from the welcome page, and email them the link. */
export async function inviteFromWelcome(
  user: EffectiveUser,
  input: { email: string; role: RoleId | null },
): Promise<{ url: string; emailed: boolean }> {
  await requireWelcomeOwner(user);
  const invite = await createInvite(user.workspaceId, user.id, { email: input.email, role: input.role, inviterRole: user.role });
  const url = `${appUrl()}/invite/${invite.token}`;
  const identity = await loadWorkspaceIdentity(user.workspaceId);
  const inviter = user.name?.trim() || user.email;
  const sent = await sendWorkspaceEmail({
    workspaceId: user.workspaceId,
    to: invite.email ?? input.email,
    subject: `${inviter} invited you to ${identity.companyName} on ${identity.productName}`,
    text: `${inviter} invited you to join ${identity.companyName} on ${identity.productName}. Use this link to create your account:\n\n${url}\n`,
    html: `<p>${escapeHtml(inviter)} invited you to join ${escapeHtml(identity.companyName)} on ${escapeHtml(identity.productName)}.</p><p><a href="${escapeHtml(url)}">Create your account</a></p>`,
  }).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (!sent.ok) console.error("[onboarding] invite email not sent:", sent.error);
  return { url, emailed: sent.ok };
}

/**
 * The welcome email, after the public sign-up has made the business. Never throws: a mail
 * failure must not undo or block the business that was just made.
 */
export async function sendWelcomeEmail(input: {
  workspaceId: string;
  to: string;
  ownerName: string | null;
  trialEndsAt: Date | null;
}): Promise<boolean> {
  try {
    const ws = await loadOnboardingWorkspace(input.workspaceId);
    if (!onboardingEligible(ws)) return false;
    const identity = await loadWorkspaceIdentity(input.workspaceId);
    const mail = renderWelcomeEmail({
      identity,
      firstName: input.ownerName?.split(/\s+/)[0] ?? null,
      actionUrl: `${appUrl()}${WELCOME_PATH}`,
      actionLabel: "Open the welcome page",
      trialEndsAt: ws!.billingStatus === "TRIALING" ? input.trialEndsAt : null,
      appOrigin: appUrl(),
    });
    const sent = await sendWorkspaceEmail({ workspaceId: input.workspaceId, to: input.to, ...mail });
    if (!sent.ok) console.error("[onboarding] welcome email not sent:", sent.error);
    return sent.ok;
  } catch (error) {
    console.error("[onboarding] welcome email failed:", error);
    return false;
  }
}
