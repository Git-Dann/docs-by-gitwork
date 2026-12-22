/**
 * Integration connections: made by a Gitwork admin, completed by the client through a connect
 * link (docs/jira-sync-plan.md, CLAUDE.md §193).
 *
 *   admin: "Connect Jira"  → a PENDING connection + a link /connect/<token> (14 days)
 *   client: opens the link → Atlassian's own approval screen → back to the link → picks a project
 *   → CONNECTED, and the first sync starts.
 *
 * The link token and the OAuth state are stored only as hashes. The state is also tied to the
 * browser that started it (an httpOnly cookie holding the link token), so a stolen callback URL
 * can't attach someone else's Jira to the connection.
 */

import { publicLinkUrl } from "@/lib/public-links";
import { loadPublicHost } from "@/server/public-links";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { hashToken, looksLikeToken, newToken } from "@/server/integrations/tokens";
import { sealTokens } from "@/server/integrations/credentials";
import { JiraApi, type JiraProject } from "@/server/integrations/jira/api";
import {
  exchangeJiraCode,
  jiraAccessibleSites,
  jiraAuthorizeUrl,
  jiraOAuthConfigured,
  type JiraSite,
} from "@/server/integrations/jira/oauth";
import type { IntegrationConnectionDTO, ConnectLinkView } from "@/types/integrations";

export const CONNECT_LINK_DAYS = 14;
const STATE_MINUTES = 15;

export class IntegrationError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

function appBase(): string {
  return (process.env.NEXTAUTH_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

export function connectUrl(token: string, host: string | null = null): string {
  // On the business's own domain once verified (§423); the app's otherwise, as before.
  return publicLinkUrl("connect", token, { appOrigin: appBase(), host });
}

function parseSites(raw: unknown): JiraSite[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s) => {
    const o = s as Record<string, unknown>;
    return typeof o?.id === "string" && typeof o.url === "string" && typeof o.name === "string" ? [{ id: o.id, url: o.url, name: o.name }] : [];
  });
}

type ConnectionRow = Awaited<ReturnType<typeof prisma.integrationConnection.findFirstOrThrow>>;

export function toConnectionDTO(c: ConnectionRow, linkedCount: number): IntegrationConnectionDTO {
  const stats = (c.lastSyncStats ?? null) as IntegrationConnectionDTO["lastSyncStats"];
  return {
    id: c.id,
    provider: c.provider,
    status: c.status,
    siteUrl: c.siteUrl,
    siteName: c.siteName,
    scopeKey: c.scopeKey,
    scopeName: c.scopeName,
    connectedByName: c.connectedByName,
    connectedAt: c.connectedAt?.toISOString() ?? null,
    connectExpiresAt: c.connectExpiresAt?.toISOString() ?? null,
    lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
    lastSyncError: c.lastSyncError,
    lastSyncStats: stats,
    syncing: Boolean(c.syncLockedUntil && c.syncLockedUntil > new Date()),
    linkedCount,
    createdAt: c.createdAt.toISOString(),
  };
}

export async function listClientConnections(workspaceId: string, clientId: string): Promise<IntegrationConnectionDTO[]> {
  const rows = await prisma.integrationConnection.findMany({
    where: { workspaceId, clientId },
    orderBy: { createdAt: "asc" },
  });
  const counts = rows.length
    ? await prisma.integrationLink.groupBy({ by: ["connectionId"], where: { connectionId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
    : [];
  const byId = new Map(counts.map((c) => [c.connectionId, c._count._all]));
  return rows.map((r) => toConnectionDTO(r, byId.get(r.id) ?? 0));
}

/**
 * Start (or restart) connecting a client's Jira. One Jira connection per client: an existing one
 * is reused and given a fresh link, so its links to tasks survive and nothing is imported twice.
 */
export async function createJiraConnectLink(input: {
  workspaceId: string;
  clientId: string;
  actorId: string;
}): Promise<{ connection: IntegrationConnectionDTO; connectUrl: string }> {
  if (!jiraOAuthConfigured()) {
    throw new IntegrationError("The Atlassian app isn't configured on this server yet (ATLASSIAN_CLIENT_ID / SECRET).", 503);
  }
  const token = newToken();
  const expires = new Date(Date.now() + CONNECT_LINK_DAYS * 86_400_000);
  const existing = await prisma.integrationConnection.findFirst({
    where: { workspaceId: input.workspaceId, clientId: input.clientId, provider: "JIRA" },
    orderBy: { createdAt: "asc" },
  });
  const row = existing
    ? await prisma.integrationConnection.update({
        where: { id: existing.id },
        data: {
          connectTokenHash: hashToken(token),
          connectExpiresAt: expires,
          oauthStateHash: null,
          oauthStateExpiresAt: null,
          // A live connection keeps syncing until the client completes the new link.
          ...(existing.status === "DISCONNECTED" ? { status: "PENDING" as const } : {}),
        },
      })
    : await prisma.integrationConnection.create({
        data: {
          workspaceId: input.workspaceId,
          clientId: input.clientId,
          provider: "JIRA",
          status: "PENDING",
          connectTokenHash: hashToken(token),
          connectExpiresAt: expires,
          createdById: input.actorId,
        },
      });
  await recordAuditEntry({
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: "integrations.connect_link.created",
    target: input.clientId,
    metadata: { provider: "JIRA", connectionId: row.id },
  });
  const linked = await prisma.integrationLink.count({ where: { connectionId: row.id } });
  return { connection: toConnectionDTO(row, linked), connectUrl: connectUrl(token, await loadPublicHost(input.workspaceId)) };
}

export async function disconnectConnection(input: { workspaceId: string; clientId: string; connectionId: string; actorId: string }): Promise<void> {
  const res = await prisma.integrationConnection.updateMany({
    where: { id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId },
    // Tokens are dropped; links are kept so reconnecting later doesn't duplicate any task.
    data: { status: "DISCONNECTED", credentials: null, connectTokenHash: null, connectExpiresAt: null, oauthStateHash: null, pendingSites: [] },
  });
  if (res.count === 0) throw new IntegrationError("Connection not found.", 404);
  await recordAuditEntry({
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: "integrations.connection.disconnected",
    target: input.clientId,
    metadata: { connectionId: input.connectionId },
  });
}

// ── The client's side: the connect link ─────────────────────────────────────────────────────────

async function connectionForToken(token: string) {
  if (!looksLikeToken(token)) return null;
  return prisma.integrationConnection.findFirst({
    where: { connectTokenHash: hashToken(token) },
    include: { client: { select: { name: true, workspaceId: true } } },
  });
}

/** The workspace a connect link belongs to, for branding its page (§271). */
export async function connectLinkWorkspaceId(token: string): Promise<string | null> {
  return (await connectionForToken(token))?.client.workspaceId ?? null;
}

/** What the connect page shows. Says nothing about the client beyond its name. */
export async function connectLinkView(token: string): Promise<ConnectLinkView | null> {
  const c = await connectionForToken(token);
  if (!c) return null;
  const base = { provider: c.provider, clientName: c.client.name };
  const live = Boolean(c.connectExpiresAt && c.connectExpiresAt > new Date()) && c.status !== "DISCONNECTED";
  // A used link (or one superseded by a reconnect that finished) only ever shows "done".
  if (!live) return c.status === "CONNECTED" ? { ...base, step: "done", siteName: c.siteName, projectName: c.scopeName } : { ...base, step: "expired" };
  const sites = parseSites(c.pendingSites);
  if (c.credentials && sites.length) return { ...base, step: "choose-project", siteName: sites.length === 1 ? sites[0].name : null };
  return { ...base, step: "approve" };
}

async function requireLiveConnection(token: string) {
  const c = await connectionForToken(token);
  if (!c || c.status === "DISCONNECTED" || !c.connectExpiresAt || c.connectExpiresAt < new Date()) {
    throw new IntegrationError("This connect link has expired. Ask Gitwork for a new one.", 410);
  }
  return c;
}

/** Begin the Atlassian approval. Returns where to send the browser. */
export async function startJiraApproval(token: string): Promise<string> {
  const c = await requireLiveConnection(token);
  const state = newToken();
  await prisma.integrationConnection.update({
    where: { id: c.id },
    data: { oauthStateHash: hashToken(state), oauthStateExpiresAt: new Date(Date.now() + STATE_MINUTES * 60_000) },
  });
  return jiraAuthorizeUrl(state);
}

/**
 * Atlassian redirected back. `linkToken` comes from the cookie set when the approval started, so
 * the state must belong to the same connection as the link in this browser.
 */
export async function completeJiraApproval(input: { state: string; code: string; linkToken: string }): Promise<void> {
  if (!looksLikeToken(input.state) || !looksLikeToken(input.linkToken)) throw new IntegrationError("That approval didn't come from this browser.", 400);
  const c = await prisma.integrationConnection.findFirst({ where: { oauthStateHash: hashToken(input.state) } });
  if (!c || c.connectTokenHash !== hashToken(input.linkToken)) throw new IntegrationError("That approval didn't come from this browser.", 400);
  if (!c.oauthStateExpiresAt || c.oauthStateExpiresAt < new Date()) throw new IntegrationError("The approval took too long. Please start again.", 400);
  // One use.
  await prisma.integrationConnection.update({ where: { id: c.id }, data: { oauthStateHash: null, oauthStateExpiresAt: null } });

  const tokens = await exchangeJiraCode(input.code);
  const sites = await jiraAccessibleSites(tokens.accessToken);
  if (!sites.length) throw new IntegrationError("That Atlassian account has no Jira site we can reach.", 400);
  await prisma.integrationConnection.update({
    where: { id: c.id },
    data: { credentials: sealTokens(tokens), pendingSites: sites as unknown as object },
  });
}

export interface ProjectChoice {
  siteId: string;
  siteName: string;
  projects: JiraProject[];
}

export async function listProjectsForLink(token: string): Promise<ProjectChoice[]> {
  const c = await requireLiveConnection(token);
  const sites = parseSites(c.pendingSites);
  if (!c.credentials || !sites.length) throw new IntegrationError("Approve access in Jira first.", 409);
  const out: ProjectChoice[] = [];
  for (const site of sites) {
    out.push({ siteId: site.id, siteName: site.name, projects: await new JiraApi(c.id, site.id).listProjects() });
  }
  return out;
}

/** The client picked a project: the connection goes live. Returns the connection id to sync. */
export async function chooseProjectForLink(token: string, input: { siteId: string; projectKey: string }): Promise<string> {
  const c = await requireLiveConnection(token);
  const site = parseSites(c.pendingSites).find((s) => s.id === input.siteId);
  if (!c.credentials || !site) throw new IntegrationError("Approve access in Jira first.", 409);
  const api = new JiraApi(c.id, site.id);
  const project = (await api.listProjects()).find((p) => p.key === input.projectKey);
  if (!project) throw new IntegrationError("That project isn't visible to the account you approved with.", 400);
  const me = await api.myself().catch(() => ({ displayName: null }));

  // Another client of this business already syncing this exact project would make two boards
  // fight. Only this workspace's: whether another business uses the project is not ours to say (§270).
  const clash = await prisma.integrationConnection.findFirst({
    where: { id: { not: c.id }, workspaceId: c.workspaceId, provider: "JIRA", siteId: site.id, scopeKey: project.key, status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } },
    select: { id: true },
  });
  if (clash) throw new IntegrationError("That Jira project is already connected to Foundry elsewhere. Ask Gitwork to check.", 409);

  await prisma.integrationConnection.update({
    where: { id: c.id },
    data: {
      status: "CONNECTED",
      siteId: site.id,
      siteUrl: site.url,
      siteName: site.name,
      scopeKey: project.key,
      scopeName: project.name,
      connectedByName: me.displayName,
      connectedAt: new Date(),
      pendingSites: [],
      lastSyncError: null,
      // The link is spent: reopening it shows "connected", and it can't approve a second account.
      connectExpiresAt: new Date(),
      // A changed project starts from scratch; the same project carries on from where it was.
      ...(c.scopeKey && (c.scopeKey !== project.key || c.siteId !== site.id) ? { lastSyncedAt: null } : {}),
    },
  });
  await recordAuditEntry({
    workspaceId: c.workspaceId,
    actorId: null,
    action: "integrations.connection.connected",
    target: c.clientId,
    metadata: { connectionId: c.id, provider: c.provider, site: site.url, project: project.key, approvedBy: me.displayName },
  });
  return c.id;
}
