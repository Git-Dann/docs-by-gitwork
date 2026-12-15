/**
 * What a business has connected (CLAUDE.md §273), for Settings → Integrations and the Platform
 * console. Says only whether each service is connected and to what; never a credential.
 */

import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { getSlackBotToken } from "@/server/slack/client";
import { slackOAuthConfigured } from "@/server/slack/oauth";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { connectionRow } from "@/server/connections/workspace-connections";
import { businessGoogleClientConfigured, googleTier, restrictedScopesApproved } from "@/server/google-business-oauth";
import { envSmtp, platformSender } from "@/server/email";
import { aiKeyFor, type KeyedAiProvider } from "@/server/ai-keys";

export interface ConnectedServices {
  isGitwork: boolean;
  slack: {
    configured: boolean;
    connected: boolean;
    /** Added with "Add to Slack" (the shared app), not a pasted token. */
    viaFoundryApp: boolean;
    teamName: string | null;
    needsReconnect: boolean;
    lastError: string | null;
  };
  google: {
    configured: boolean;
    restrictedApproved: boolean;
    connected: boolean;
    email: string | null;
    tier: 1 | 2 | null;
  };
  github: { connected: boolean; login: string | null; detail: string | null; needsReconnect: boolean; lastError: string | null };
}

/**
 * Starts a query inside a `then`, so a synchronous throw (a missing table, in a test's mock) becomes
 * a rejection of this promise, and no query already started beside it is left unhandled.
 */
const later = <T>(run: () => PromiseLike<T>): Promise<T> => Promise.resolve().then(run);

export async function connectedServicesFor(workspaceId: string, userId: string): Promise<ConnectedServices> {
  const [ws, user, slackConn, githubConn, isGitwork] = await Promise.all([
    later(() =>
      prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { slackBotToken: true, slackBotTokenEncrypted: true, slackTeamName: true },
      })),
    later(() =>
      prisma.user.findUnique({
        where: { id: userId },
        select: { googleBusinessRefreshToken: true, googleBusinessEmail: true, googleBusinessScopes: true },
      })),
    later(() => connectionRow(workspaceId, "SLACK")),
    later(() => connectionRow(workspaceId, "GITHUB")),
    later(() => isGitworkWorkspace(workspaceId)),
  ]);
  const slackToken = getSlackBotToken(ws);
  const googleConnected = Boolean(user?.googleBusinessRefreshToken);
  return {
    isGitwork,
    slack: {
      configured: slackOAuthConfigured(),
      connected: Boolean(slackToken),
      viaFoundryApp: slackConn?.status === "CONNECTED",
      teamName: ws?.slackTeamName ?? slackConn?.externalName ?? null,
      needsReconnect: slackConn?.status === "NEEDS_RECONNECT",
      lastError: slackConn?.status === "CONNECTED" ? null : slackConn?.lastError ?? null,
    },
    google: {
      configured: businessGoogleClientConfigured(),
      restrictedApproved: restrictedScopesApproved(),
      connected: googleConnected,
      email: user?.googleBusinessEmail ?? null,
      tier: googleConnected ? googleTier(user?.googleBusinessScopes ?? []) : null,
    },
    github: {
      connected: githubConn?.status === "CONNECTED",
      login: githubConn?.status === "CONNECTED" ? githubConn.externalId : null,
      detail: githubConn?.status === "CONNECTED" ? githubConn.externalName : null,
      needsReconnect: githubConn?.status === "NEEDS_RECONNECT",
      lastError: githubConn?.lastError ?? null,
    },
  };
}

/** One business's integration health, for the Platform console. */
export interface IntegrationHealth {
  slack: "connected" | "not connected";
  google: string;
  github: "connected" | "server token" | "not connected";
  email: "own settings" | "Foundry's server" | "Foundry's sender" | "Gitwork's mailbox (set the platform sender)" | "not set up";
  ai: "own key" | "Gitwork's keys" | "not set up";
}

export async function integrationHealthFor(workspaceId: string): Promise<IntegrationHealth> {
  const [ws, githubConn, isGitwork, members, googleConnected] = await Promise.all([
    later(() =>
      prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          slackBotToken: true,
          slackBotTokenEncrypted: true,
          emailProvider: true,
          emailApiKey: true,
          aiProvider: true,
          anthropicApiKey: true,
          openaiApiKey: true,
          geminiApiKey: true,
          localLlmUrl: true,
          platformAiKeysAllowed: true,
        },
      })),
    later(() => connectionRow(workspaceId, "GITHUB")),
    later(() => isGitworkWorkspace(workspaceId)),
    later(() => prisma.workspaceMember.count({ where: { workspaceId, ...ACTIVE_MEMBER } })),
    later(() =>
      prisma.workspaceMember.count({
        where: {
          workspaceId,
          ...ACTIVE_MEMBER,
          user: { OR: [{ googleBusinessRefreshToken: { not: null } }, { googleOAuthRefreshToken: { not: null } }] },
        },
      })),
  ]);
  const chosen = ws?.aiProvider ?? "ANTHROPIC";
  const local = chosen === "LOCAL";
  const provider: KeyedAiProvider = chosen === "OPENAI" ? "OPENAI" : chosen === "GEMINI" ? "GEMINI" : "ANTHROPIC";
  const ownAi = local ? Boolean(ws?.localLlmUrl) : Boolean(ws && aiKeyFor(provider, { ...ws, platformAiKeysAllowed: false }, "env"));
  const platformAi = Boolean(ws?.platformAiKeysAllowed && aiKeyFor(provider, ws, "env"));
  return {
    slack: getSlackBotToken(ws) ? "connected" : "not connected",
    google: `${googleConnected} of ${members} connected`,
    github: isGitwork ? (process.env.GITHUB_TOKEN?.trim() ? "server token" : "not connected") : githubConn?.status === "CONNECTED" ? "connected" : "not connected",
    // A business without its own sender uses Foundry's platform sender (§372); until that is
    // set, its mail still leaves through Gitwork's mailbox, which the console says plainly.
    email: ws?.emailProvider || ws?.emailApiKey
      ? "own settings"
      : isGitwork
        ? envSmtp() ? "Foundry's server" : "not set up"
        : platformSender() ? "Foundry's sender" : envSmtp() ? "Gitwork's mailbox (set the platform sender)" : "not set up",
    ai: ownAi ? "own key" : platformAi ? "Gitwork's keys" : "not set up",
  };
}
