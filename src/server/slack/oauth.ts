/**
 * "Add to Slack" through the shared Foundry app (CLAUDE.md §273, docs/setup/slack-app.md).
 *
 * Gitwork has its own Slack app and pastes its bot token and signing secret in Settings. Every
 * other business installs ONE shared app, owned by Gitwork, with OAuth v2. The install writes the
 * bot token to the SAME Workspace fields Gitwork's pasted token uses (`slackBotTokenEncrypted`,
 * `slackTeamId` and the rest), so every existing Slack reader works unchanged, and records a
 * `WorkspaceConnection` SLACK row: that row is what tells signature checks to use the shared
 * app's signing secret (env SLACK_SIGNING_SECRET) for this workspace (src/server/slack/signing.ts).
 */

import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/encryption";
import { recordAuditEntry } from "@/server/audit-log";
import { getSlackBotToken } from "@/server/slack/client";
import { appBase } from "@/server/connections/oauth-state";
import { liveConnection, markDisconnected, saveConnection } from "@/server/connections/workspace-connections";

/** The bot scopes in docs/slack-app-manifest.multi.json (src/lib/slack-manifest.ts); slack-manifest.test.ts keeps them in step. */
export const SLACK_BOT_SCOPES = [
  "app_mentions:read",
  "chat:write",
  "chat:write.public",
  "chat:write.customize",
  "channels:read",
  "channels:history",
  "channels:manage",
  "groups:read",
  "groups:history",
  "groups:write",
  "im:history",
  "im:read",
  "im:write",
  "users:read",
  "users:read.email",
  "team:read",
  "conversations.connect:write",
  "conversations.connect:manage",
  "commands",
] as const;

export class SlackInstallError extends Error {
  constructor(
    message: string,
    /** "confirm" asks the admin to confirm replacing a Slack set up by pasting a token. */
    public readonly code: "confirm" | "taken" | "refused" | "config" = "refused",
  ) {
    super(message);
  }
}

/** Is the shared app configured on this server? Without it the button is greyed. */
export function slackOAuthConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.SLACK_CLIENT_ID?.trim() && env.SLACK_CLIENT_SECRET?.trim() && env.SLACK_SIGNING_SECRET?.trim());
}

export function slackRedirectUri(): string {
  return `${appBase()}/api/integrations/slack/callback`;
}

export function slackAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.SLACK_CLIENT_ID?.trim() ?? "",
    scope: SLACK_BOT_SCOPES.join(","),
    redirect_uri: slackRedirectUri(),
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

export interface SlackInstall {
  botToken: string;
  teamId: string;
  teamName: string | null;
  botUserId: string | null;
  appId: string | null;
}

/** Trades Slack's code for the bot token (oauth.v2.access). */
export async function exchangeSlackCode(code: string): Promise<SlackInstall> {
  const res = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.SLACK_CLIENT_ID?.trim() ?? "",
      client_secret: process.env.SLACK_CLIENT_SECRET?.trim() ?? "",
      redirect_uri: slackRedirectUri(),
    }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    access_token?: string;
    token_type?: string;
    bot_user_id?: string;
    app_id?: string;
    team?: { id?: string; name?: string };
  };
  if (!body.ok || !body.access_token || !body.team?.id) {
    throw new SlackInstallError(`Slack didn't finish the install (${body.error ?? `HTTP ${res.status}`}).`);
  }
  if (body.token_type && body.token_type !== "bot") throw new SlackInstallError("Slack returned a user token, not a bot token.");
  return {
    botToken: body.access_token,
    teamId: body.team.id,
    teamName: body.team.name ?? null,
    botUserId: body.bot_user_id ?? null,
    appId: body.app_id ?? null,
  };
}

/** Does this workspace have Slack set up by pasting a token (Gitwork's way), rather than the shared app? */
export async function hasPastedSlack(workspaceId: string): Promise<boolean> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { slackBotToken: true, slackBotTokenEncrypted: true },
  });
  if (!getSlackBotToken(ws)) return false;
  return !(await liveConnection(workspaceId, "SLACK"));
}

/**
 * Before sending anyone to Slack: refuse to start an install that would silently replace a
 * pasted-token setup. `replace` is the admin's explicit confirmation.
 */
export async function assertSlackInstallAllowed(workspaceId: string, replace: boolean): Promise<void> {
  if (!slackOAuthConfigured()) throw new SlackInstallError("Slack isn't set up on this server yet.", "config");
  if (!replace && (await hasPastedSlack(workspaceId))) {
    throw new SlackInstallError(
      "This workspace already has Slack set up with a pasted token. Adding the Foundry app replaces it.",
      "confirm",
    );
  }
}

/**
 * Stores a finished install on the workspace. Refuses a Slack team already connected to ANOTHER
 * Foundry workspace: team ids route every Slack request (workspace-routing.ts), so one team can
 * belong to one business only.
 */
export async function completeSlackInstall(input: {
  workspaceId: string;
  actorId: string;
  install: SlackInstall;
  replace: boolean;
}): Promise<void> {
  const { workspaceId, install } = input;
  const taken = await prisma.workspace.findFirst({
    where: { slackTeamId: install.teamId, id: { not: workspaceId } },
    select: { id: true },
  });
  if (taken) {
    throw new SlackInstallError(
      "That Slack workspace is already connected to another business on Foundry. Disconnect it there first.",
      "taken",
    );
  }
  // Checked again at the end of the round trip: a token pasted while the admin was in Slack.
  if (!input.replace && (await hasPastedSlack(workspaceId))) {
    throw new SlackInstallError("This workspace already has Slack set up with a pasted token.", "confirm");
  }
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: {
      slackBotTokenEncrypted: encrypt(install.botToken),
      // The legacy plaintext column must not shadow the new token on a rollback.
      slackBotToken: null,
      // A pasted app's signing secret would verify the wrong app; the shared one is in env.
      slackSigningSecretEncrypted: null,
      slackTeamId: install.teamId,
      slackTeamName: install.teamName,
      slackBotUserId: install.botUserId,
      slackAppId: install.appId,
    },
  });
  await saveConnection({
    workspaceId,
    provider: "SLACK",
    externalId: install.teamId,
    externalName: install.teamName,
    connectedById: input.actorId,
  });
  await recordAuditEntry({
    workspaceId,
    actorId: input.actorId,
    action: "integration.slack.connected",
    target: install.teamId,
    metadata: { teamName: install.teamName, replacedPastedToken: input.replace },
  });
}

/** Clears the token and team id. Used by Disconnect and by Slack telling us the app was removed. */
export async function disconnectSlack(workspaceId: string, actorId: string | null, reason: string | null = null): Promise<void> {
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: {
      slackBotToken: null,
      slackBotTokenEncrypted: null,
      slackTeamId: null,
      slackTeamName: null,
      slackBotUserId: null,
      slackAppId: null,
    },
  });
  await markDisconnected(workspaceId, "SLACK", reason);
  await recordAuditEntry({
    workspaceId,
    actorId,
    action: "integration.slack.disconnected",
    metadata: reason ? { reason } : undefined,
  });
}

/**
 * Slack's `app_uninstalled` / `tokens_revoked` for a workspace on the shared app. Only acts for
 * the shared app: Gitwork's own app is managed by pasting, and nothing about it changes here.
 */
export async function handleSlackAppRemoved(input: {
  workspaceId: string;
  teamId: string | undefined;
  eventType: string;
  revokedBotIds?: string[];
}): Promise<boolean> {
  if (input.eventType !== "app_uninstalled" && input.eventType !== "tokens_revoked") return false;
  const conn = await liveConnection(input.workspaceId, "SLACK");
  if (!conn || (input.teamId && conn.externalId && conn.externalId !== input.teamId)) return false;
  if (input.eventType === "tokens_revoked") {
    // Only the bot token matters; a user revoking their own user token leaves the bot working.
    const ws = await prisma.workspace.findUnique({ where: { id: input.workspaceId }, select: { slackBotUserId: true } });
    const revoked = input.revokedBotIds ?? [];
    if (!revoked.length || (ws?.slackBotUserId && !revoked.includes(ws.slackBotUserId))) return false;
  }
  await disconnectSlack(input.workspaceId, null, input.eventType === "app_uninstalled" ? "The Foundry app was removed from Slack." : "Slack revoked Foundry's token.");
  return true;
}
