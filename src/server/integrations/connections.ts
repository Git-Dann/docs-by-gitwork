/**
 * Integration connections: made by an Admin, completed by the client through a connect link
 * (docs/jira-sync-plan.md, CLAUDE.md §193, §445).
 *
 *   admin: Add → a tool     → a PENDING connection + a link /connect/<token> (14 days)
 *   client: opens the link  → approves on the tool's own screen (OAuth), or pastes a key
 *                           → picks what to sync → CONNECTED, and the first sync starts.
 *
 * The AI collector has no client side: the team gives it links or text and it is ready.
 *
 * The link token and the OAuth state are stored only as hashes. The state is also tied to the
 * browser that started it (an httpOnly cookie holding the link token), so a stolen callback URL
 * can't attach someone else's account to the connection.
 */

import { Prisma } from "@prisma/client";
import { publicLinkUrl } from "@/lib/public-links";
import { loadPublicHost } from "@/server/public-links";
import { prisma } from "@/lib/prisma";
import { isPush, PROVIDERS, providerInfo, usesConnectLink, type IntegrationProviderId } from "@/lib/integrations/providers";
import { statusPlaces, type SeenStatus } from "@/lib/integrations/status-map";
import { splitLinks } from "@/lib/integrations/collect";
import { recordAuditEntry, type AuditAction } from "@/server/audit-log";
import { assertWithinRateLimit } from "@/server/rate-limit";
import { hashToken, looksLikeToken, newToken } from "@/server/integrations/tokens";
import { openSecrets, sealSecrets, sealTokens } from "@/server/integrations/credentials";
import { ADAPTERS } from "@/server/integrations/adapters";
import { parseChoices, settled, type Choices, type ColumnsResponse } from "@/lib/integrations/columns";
import { samePeople, type PeopleResponse, type PersonMatch } from "@/lib/integrations/people";
import { forgetPeople, readPeople, teamPeople } from "@/server/integrations/people";
import { contextFor, stopBeingTold } from "@/server/integrations/hooks";
import { whyStuck } from "@/server/integrations/engine";
import type { ProviderScope, ProviderSource } from "@/server/integrations/adapters/types";
import { appBase, pushUrl } from "@/server/integrations/urls";
import { exchangeJiraCode, jiraAccessibleSites, jiraAuthorizeUrl, jiraOAuthConfigured, type JiraSite } from "@/server/integrations/jira/oauth";
import type { ConnectLinkView, ConnectScopeGroup, IntegrationConnectionDTO, IntegrationProviderOption, IntegrationsResponse } from "@/types/integrations";

export const CONNECT_LINK_DAYS = 14;
export const MAX_CONNECTIONS_PER_CLIENT = 20;
const STATE_MINUTES = 15;

export class IntegrationError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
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

/** How many stuck cards the Portal card names. The rest are counted. */
const STUCK_SHOWN = 5;
type Stuck = Pick<IntegrationConnectionDTO, "stuckCount" | "stuck">;
const NOTHING_STUCK: Stuck = { stuckCount: 0, stuck: [] };

export function toConnectionDTO(c: ConnectionRow, linkedCount: number, reviewCount: number, stuck: Stuck = NOTHING_STUCK): IntegrationConnectionDTO {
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
    lastSyncStats: (c.lastSyncStats ?? null) as IntegrationConnectionDTO["lastSyncStats"],
    syncing: Boolean(c.syncLockedUntil && c.syncLockedUntil > new Date()),
    linkedCount,
    reviewCount,
    instant: Boolean(c.status === "CONNECTED" && c.hookId && c.hookHeardAt),
    sendChanges: providerInfo(c.provider).writes ? c.sendChanges : null,
    ...stuck,
    statuses: namedStatuses(c),
    ownColumns: providerInfo(c.provider).ownColumns === true,
    ownPeople: providerInfo(c.provider).assigns !== undefined,
    createdAt: c.createdAt.toISOString(),
  };
}

function namedStatuses(c: ConnectionRow): IntegrationConnectionDTO["statuses"] {
  const places = providerInfo(c.provider).namedStatuses ? statusPlaces(c.lastSyncStats, c.config) : [];
  return places.length ? places : null;
}

/** Cards whose change the tool wouldn't take (§447). Only while changes are being sent. */
async function stuckCards(row: ConnectionRow): Promise<Stuck> {
  if (!row.sendChanges) return NOTHING_STUCK;
  const where = { connectionId: row.id, entityType: "TASK", stuck: true };
  const [stuckCount, links] = await Promise.all([
    prisma.integrationLink.count({ where }),
    prisma.integrationLink.findMany({ where, select: { localId: true, externalKey: true, holds: true }, orderBy: { updatedAt: "desc" }, take: STUCK_SHOWN }),
  ]);
  if (!links.length) return { stuckCount, stuck: [] };
  const cards = await prisma.task.findMany({ where: { id: { in: links.map((l) => l.localId) }, workspaceId: row.workspaceId, clientId: row.clientId }, select: { id: true, title: true } });
  const titles = new Map(cards.map((t) => [t.id, t.title]));
  return { stuckCount, stuck: links.flatMap((l) => (titles.has(l.localId) ? [{ taskId: l.localId, key: l.externalKey, title: titles.get(l.localId)!, reasons: whyStuck(l.holds) }] : [])) };
}

async function toDTO(row: ConnectionRow): Promise<IntegrationConnectionDTO> {
  const [linked, waiting, stuck] = await Promise.all([
    prisma.integrationLink.count({ where: { connectionId: row.id, entityType: "TASK" } }),
    prisma.integrationReview.count({ where: { connectionId: row.id, status: "PENDING" } }),
    stuckCards(row),
  ]);
  return toConnectionDTO(row, linked, waiting, stuck);
}

export async function listClientConnections(workspaceId: string, clientId: string): Promise<IntegrationConnectionDTO[]> {
  const rows = await prisma.integrationConnection.findMany({ where: { workspaceId, clientId }, orderBy: { createdAt: "asc" } });
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [links, reviews] = await Promise.all([
    prisma.integrationLink.groupBy({ by: ["connectionId"], where: { connectionId: { in: ids }, entityType: "TASK" }, _count: { _all: true } }),
    prisma.integrationReview.groupBy({ by: ["connectionId"], where: { connectionId: { in: ids }, status: "PENDING" }, _count: { _all: true } }),
  ]);
  const linked = new Map(links.map((c) => [c.connectionId, c._count._all]));
  const waiting = new Map(reviews.map((c) => [c.connectionId, c._count._all]));
  const stuck = await Promise.all(rows.map(stuckCards));
  return rows.map((r, i) => toConnectionDTO(r, linked.get(r.id) ?? 0, waiting.get(r.id) ?? 0, stuck[i]));
}

function unavailable(id: IntegrationProviderId): string | null {
  return id === "JIRA" && !jiraOAuthConfigured() ? "Not set up on this server yet" : null;
}

export function providerOptions(): IntegrationProviderOption[] {
  return PROVIDERS.map((p) => ({ id: p.id, unavailable: unavailable(p.id) }));
}

export async function listIntegrations(workspaceId: string, clientId: string): Promise<IntegrationsResponse> {
  return { connections: await listClientConnections(workspaceId, clientId), providers: providerOptions() };
}

async function assertRoom(workspaceId: string, clientId: string): Promise<void> {
  if ((await prisma.integrationConnection.count({ where: { workspaceId, clientId } })) >= MAX_CONNECTIONS_PER_CLIENT) {
    throw new IntegrationError(`A client can have ${MAX_CONNECTIONS_PER_CLIENT} connections. Remove one that isn't used first.`, 409);
  }
}

/**
 * Start connecting one of the client's tools, or give a connection that's there a fresh link
 * (`connectionId`), so its cards stay linked. An unfinished connection to the same tool is
 * reused, so pressing Add twice doesn't leave two.
 */
export async function createConnectLink(input: {
  workspaceId: string;
  clientId: string;
  actorId: string;
  provider: IntegrationProviderId;
  connectionId?: string;
}): Promise<{ connection: IntegrationConnectionDTO; connectUrl: string }> {
  const { workspaceId, clientId, provider } = input;
  if (!usesConnectLink(provider)) throw new IntegrationError("That isn't connected with a link.");
  const why = unavailable(provider);
  if (why) throw new IntegrationError(`${providerInfo(provider).label}: ${why}.`, 503);
  const token = newToken();
  const connectExpiresAt = new Date(Date.now() + CONNECT_LINK_DAYS * 86_400_000);
  const existing = await prisma.integrationConnection.findFirst({
    where: input.connectionId ? { id: input.connectionId, workspaceId, clientId, provider } : { workspaceId, clientId, provider, status: "PENDING", scopeKey: null },
    orderBy: { createdAt: "asc" },
  });
  if (input.connectionId && !existing) throw new IntegrationError("Connection not found.", 404);
  if (!existing) await assertRoom(workspaceId, clientId);
  const link = { connectTokenHash: hashToken(token), connectExpiresAt };
  const row = existing
    ? await prisma.integrationConnection.update({
        where: { id: existing.id },
        data: {
          ...link,
          oauthStateHash: null,
          oauthStateExpiresAt: null,
          // A half-finished approval on the old link doesn't carry over to whoever has the new one.
          pendingSites: [],
          // A live connection keeps syncing until the client completes the new link.
          ...(existing.status === "DISCONNECTED" ? { status: "PENDING" as const } : {}),
          // Never connected, so nobody has been told otherwise: the page they'll open says so.
          ...(existing.scopeKey ? {} : { sendChanges: providerInfo(provider).writes }),
        },
      })
    : await prisma.integrationConnection.create({ data: { workspaceId, clientId, provider, status: "PENDING", ...link, sendChanges: providerInfo(provider).writes, createdById: input.actorId } });
  await recordAuditEntry({ workspaceId, actorId: input.actorId, action: "integrations.connect_link.created", target: clientId, metadata: { provider, connectionId: row.id } });
  return { connection: await toDTO(row), connectUrl: connectUrl(token, await loadPublicHost(workspaceId)) };
}

/** Set up the AI collector: links to read, pasted text, or both. Nothing is read until it runs. */
export async function createCollector(input: {
  workspaceId: string;
  clientId: string;
  actorId: string;
  name?: string;
  links: string[];
  text?: string;
  brief?: string;
}): Promise<IntegrationConnectionDTO> {
  const { workspaceId, clientId } = input;
  const links = splitLinks(input.links.join("\n"));
  const text = input.text?.trim() ?? "";
  if (!links.length && !text) throw new IntegrationError("Add a link or paste some text.");
  await assertRoom(workspaceId, clientId);
  const row = await prisma.integrationConnection.create({
    data: {
      workspaceId,
      clientId,
      provider: "AI",
      status: "CONNECTED",
      scopeKey: "collector",
      scopeName: input.name?.trim() || firstSourceName(links),
      credentials: sealSecrets({ links: links.join("\n"), text, brief: input.brief?.trim() ?? "" }),
      connectedAt: new Date(),
      createdById: input.actorId,
    },
  });
  await recordAuditEntry({ workspaceId, actorId: input.actorId, action: "integrations.connection.connected", target: clientId, metadata: { connectionId: row.id, provider: "AI", links: links.length, pasted: Boolean(text) } });
  return toDTO(row);
}

/**
 * An address an automation can send work to (§448), or a new one for a connection that's there:
 * the old one stops working at once. It's shown this once, and only its hash is kept.
 */
export async function createPushAddress(input: { workspaceId: string; clientId: string; actorId: string; name?: string; connectionId?: string }): Promise<{ connection: IntegrationConnectionDTO; connectUrl: string }> {
  const { workspaceId, clientId } = input;
  const existing = input.connectionId ? await prisma.integrationConnection.findFirst({ where: { id: input.connectionId, workspaceId, clientId, provider: "PUSH" }, select: { id: true } }) : null;
  if (input.connectionId && !existing) throw new IntegrationError("Connection not found.", 404);
  if (!existing) await assertRoom(workspaceId, clientId);
  const key = newToken();
  const live = { status: "CONNECTED" as const, pushKeyHash: hashToken(key), lastSyncError: null };
  const row = existing
    ? await prisma.integrationConnection.update({ where: { id: existing.id }, data: live })
    : await prisma.integrationConnection.create({ data: { workspaceId, clientId, provider: "PUSH", ...live, scopeKey: "push", scopeName: input.name?.trim() || "Automation", connectedAt: new Date(), createdById: input.actorId } });
  await recordAuditEntry({ workspaceId, actorId: input.actorId, action: "integrations.push_address.created", target: clientId, metadata: { connectionId: row.id, replaced: Boolean(existing) } });
  return { connection: await toDTO(row), connectUrl: pushUrl(key) };
}

function firstSourceName(links: string[]): string {
  if (!links.length) return "Pasted text";
  try {
    const host = new URL(/^https?:\/\//i.test(links[0]) ? links[0] : `https://${links[0]}`).hostname.replace(/^www\./, "");
    return links.length > 1 ? `${host} and ${links.length - 1} more` : host;
  } catch {
    return "Links";
  }
}

export async function disconnectConnection(input: { workspaceId: string; clientId: string; connectionId: string; actorId: string }): Promise<void> {
  await stopBeingTold({ id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId });
  const res = await prisma.integrationConnection.updateMany({
    where: { id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId },
    // Keys are dropped; links are kept so reconnecting later doesn't duplicate any card.
    data: { status: "DISCONNECTED", credentials: null, connectTokenHash: null, connectExpiresAt: null, oauthStateHash: null, pendingSites: [], pushKeyHash: null, commentsFrom: null },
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

/** Take a connection off the client altogether. Its cards stay on the board, no longer linked. */
export async function removeConnection(input: { workspaceId: string; clientId: string; connectionId: string; actorId: string }): Promise<void> {
  await stopBeingTold({ id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId });
  const res = await prisma.integrationConnection.deleteMany({ where: { id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId } });
  if (res.count === 0) throw new IntegrationError("Connection not found.", 404);
  await recordAuditEntry({ workspaceId: input.workspaceId, actorId: input.actorId, action: "integrations.connection.removed", target: input.clientId, metadata: { connectionId: input.connectionId } });
}

/**
 * Switch two-way sync on or off (§447). On again starts from today: what already differs is left
 * as it is, rather than sending a backlog the client isn't expecting.
 */
export async function setSendChanges(input: { workspaceId: string; clientId: string; connectionId: string; actorId: string; sendChanges: boolean }): Promise<IntegrationConnectionDTO> {
  const where = { id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId };
  const c = await prisma.integrationConnection.findFirst({ where });
  if (!c) throw new IntegrationError("Connection not found.", 404);
  if (!providerInfo(c.provider).writes) throw new IntegrationError(`Foundry can't make changes in ${providerInfo(c.provider).label} yet.`, 409);
  if (c.sendChanges === input.sendChanges) return toDTO(c);
  const row = await prisma.$transaction(async (tx) => {
    if (input.sendChanges) await tx.integrationLink.updateMany({ where: { connectionId: c.id }, data: { holds: Prisma.DbNull, localSeenAt: null, stuck: false } });
    return tx.integrationConnection.update({ where: { id: c.id }, data: { sendChanges: input.sendChanges, ...(input.sendChanges ? { hookAskedAt: null } : {}) } });
  });
  // Nothing of ours is left in a tool we've been asked not to change. Back on, the next minute asks again.
  if (!input.sendChanges) await stopBeingTold(where);
  await recordAuditEntry({ workspaceId: input.workspaceId, actorId: input.actorId, action: "integrations.sending.changed", target: input.clientId, metadata: { connectionId: c.id, provider: c.provider, sendChanges: input.sendChanges } });
  return toDTO(row);
}

type Where = { workspaceId: string; clientId: string; connectionId: string };

async function ownConnection(input: Where): Promise<ConnectionRow> {
  const c = await prisma.integrationConnection.findFirst({ where: { id: input.connectionId, workspaceId: input.workspaceId, clientId: input.clientId } });
  if (!c) throw new IntegrationError("Connection not found.", 404);
  return c;
}

/** Save an answer about how the tool is read, and have everything read again with it. */
async function saveConfig(c: ConnectionRow, input: Where & { actorId: string }, answer: Prisma.InputJsonObject, action: AuditAction, also?: (tx: Prisma.TransactionClient) => Promise<void>): Promise<IntegrationConnectionDTO> {
  const where = { id: c.id, workspaceId: input.workspaceId, clientId: input.clientId };
  const config = c.config && typeof c.config === "object" && !Array.isArray(c.config) ? c.config : {};
  // Not during a run: it has the old answers, and would then say it was up to date.
  const saved = await prisma.$transaction(async (tx) => {
    const { count } = await tx.integrationConnection.updateMany({
      where: { ...where, OR: [{ syncLockedUntil: null }, { syncLockedUntil: { lt: new Date() } }] },
      data: { config: { ...config, ...answer }, ...(isPush(c.provider) ? {} : { lastSyncedAt: null }) },
    });
    if (count) await also?.(tx);
    return count;
  });
  if (!saved) throw new IntegrationError("It's syncing right now. Try again in a minute.", 409);
  await recordAuditEntry({ workspaceId: input.workspaceId, actorId: input.actorId, action, target: input.clientId, metadata: { connectionId: c.id, provider: c.provider } });
  return toDTO(await prisma.integrationConnection.findFirstOrThrow({ where }));
}

/**
 * Where the tool's statuses go on the board (§448). Everything is read again with the new answers,
 * so cards already here move too, unless somebody has moved them since.
 */
export async function setStatusNames(input: Where & { actorId: string; statusNames: SeenStatus[] }): Promise<IntegrationConnectionDTO> {
  const c = await ownConnection(input);
  const { namedStatuses, label } = providerInfo(c.provider);
  if (!namedStatuses) throw new IntegrationError(`${label} says what its statuses mean, so there's nothing to choose.`, 409);
  return saveConfig(c, input, { statusNames: input.statusNames.map(({ name, status }) => ({ name, status })) }, "integrations.statuses.changed");
}

const NO_COLUMNS = (label: string) => new IntegrationError(`${label} has set fields, so there are no columns to match.`, 409);

/** The table's columns as they are now, and what's been said about them (§481). */
export async function listColumns(input: Where): Promise<ColumnsResponse> {
  const c = await ownConnection(input);
  const { columns } = ADAPTERS[c.provider];
  if (!columns) throw NO_COLUMNS(providerInfo(c.provider).label);
  if (c.status !== "CONNECTED" || !c.scopeKey) throw new IntegrationError("Connect it first, then match its columns.", 409);
  const found = await columns(contextFor(c));
  return { ...found, choices: settled(parseChoices(c.config), found.columns.map((x) => x.name)) };
}

/** Which column each field comes from, and goes back to. One not mentioned is found by its name. */
export async function setColumns(input: Where & { actorId: string; columns: Choices }): Promise<IntegrationConnectionDTO> {
  const c = await ownConnection(input);
  if (!providerInfo(c.provider).ownColumns) throw NO_COLUMNS(providerInfo(c.provider).label);
  return saveConfig(c, input, { columns: input.columns }, "integrations.columns.changed");
}

async function peopleThere(c: ConnectionRow) {
  const { assigns, label } = providerInfo(c.provider);
  if (!assigns) throw new IntegrationError(`${label}'s people can't be matched to the team.`, 409);
  if (c.status !== "CONNECTED" || !c.scopeKey) throw new IntegrationError("Connect it first, then match its people.", 409);
  const team = await teamPeople(c.workspaceId);
  return { team, ...(await readPeople(c.provider, contextFor(c), team)) };
}

/** Everybody in the tool as it is now, and who in the team they are (§484). */
export async function listPeople(input: Where): Promise<PeopleResponse> {
  const { team, there, matches } = await peopleThere(await ownConnection(input));
  const known = new Set(there.map((p) => p.id));
  // Matched, but out of its list for now: still offered, or saving would quietly drop them.
  const gone = matches.flatMap((m) => (m.id && !known.has(m.id) ? [{ id: m.id, name: m.name ?? m.id }] : []));
  return {
    people: [...there.map(({ id, name }) => ({ id, name })), ...gone],
    team: team.map((t) => ({ userId: t.id, name: t.name ?? t.email ?? "Somebody", id: matches.find((m) => m.userId === t.id)?.id ?? null })),
  };
}

/** Who each of the team is in the tool. One left as it was worked out goes on being worked out. */
export async function setPeople(input: Where & { actorId: string; people: { userId: string; id: string | null }[] }): Promise<IntegrationConnectionDTO> {
  const c = await ownConnection(input);
  const { team, there, matches } = await peopleThere(c);
  const people = team.flatMap((t): PersonMatch[] => {
    const now = matches.find((m) => m.userId === t.id);
    const said = input.people.find((p) => p.userId === t.id);
    if (!said || said.id === (now?.id ?? null)) return now ? [now] : [];
    const name = there.find((p) => p.id === said.id)?.name ?? null;
    if (said.id && !name) throw new IntegrationError(`Somebody chosen isn't in ${providerInfo(c.provider).label} any more. Open this again.`, 409);
    return [{ userId: t.id, id: said.id, name, set: true }];
  });
  const used = people.flatMap((p) => p.id ?? []);
  if (new Set(used).size !== used.length) throw new IntegrationError("Each person there can only be one of the team.", 400);
  const moved = !samePeople(c.config, { people });
  return saveConfig(c, input, { people: people as unknown as Prisma.InputJsonArray }, "integrations.people.changed", moved ? (tx) => forgetPeople(tx, c.id) : undefined);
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
  const base = { provider: c.provider, clientName: c.client.name, sends: c.sendChanges };
  const live = Boolean(c.connectExpiresAt && c.connectExpiresAt > new Date()) && c.status !== "DISCONNECTED";
  // A used link (or one superseded by a reconnect that finished) only ever shows "done".
  if (!live) return c.status === "CONNECTED" ? { ...base, step: "done", scopeName: c.scopeName } : { ...base, step: "expired" };
  // Signed in through THIS link: an older sign-in, on a reconnect, has to be made again.
  if (c.credentials && parseSites(c.pendingSites).length) return { ...base, step: "choose-scope" };
  const info = providerInfo(c.provider);
  return info.auth === "oauth" ? { ...base, step: "approve" } : { ...base, step: "credentials", fields: info.fields };
}

async function requireLiveConnection(token: string) {
  const c = await connectionForToken(token);
  if (!c || c.status === "DISCONNECTED" || !c.connectExpiresAt || c.connectExpiresAt <= new Date()) {
    throw new IntegrationError("This connect link has expired. Ask for a new one.", 410);
  }
  return c;
}

/** Begin the Atlassian approval. Returns where to send the browser. */
export async function startJiraApproval(token: string): Promise<string> {
  const c = await requireLiveConnection(token);
  if (c.provider !== "JIRA") throw new IntegrationError("This link connects a different tool.");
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
  await prisma.integrationConnection.update({ where: { id: c.id }, data: { credentials: sealTokens(tokens), pendingSites: sites as unknown as Prisma.InputJsonArray } });
}

/** The keys a tool asks for, and only those, checked before anything is sent anywhere. */
export function readCredentialFields(provider: IntegrationProviderId, given: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of providerInfo(provider).fields) {
    const v = (given[f.name] ?? "").trim();
    if (!v) {
      if (f.optional) continue;
      throw new IntegrationError(`${f.label} is needed.`);
    }
    // These go in a request header, where anything else is either a mistake or an injection.
    if (!/^[\x21-\x7e]+( [\x21-\x7e]+)*$/.test(v)) throw new IntegrationError(`${f.label} has characters in it that can't be right. Copy it again.`);
    out[f.name] = v;
  }
  return out;
}

/** The client pasted their key: try it, and keep it only if it works. */
export async function saveCredentialsForLink(token: string, given: Record<string, string>): Promise<void> {
  const c = await requireLiveConnection(token);
  const info = providerInfo(c.provider);
  if (info.auth !== "key" && info.auth !== "feed") throw new IntegrationError("This link doesn't take a key.");
  const secrets = readCredentialFields(c.provider, given);
  await assertWithinRateLimit({ bucket: `integration-connect:${c.id}`, max: 30, windowMs: 60 * 60_000, message: "That's a lot of tries. Please wait an hour." });
  const scopes = await ADAPTERS[c.provider].listScopes({ connectionId: c.id, workspaceId: c.workspaceId, secrets, sites: [] });
  if (!scopes.length) throw new IntegrationError(`That works, but it can't see any ${plural(info.scope)}. Use one that can.`);
  await prisma.integrationConnection.update({
    where: { id: c.id },
    // The marker that this link has been signed in (see connectLinkView).
    data: { credentials: sealSecrets(secrets), pendingSites: [{ id: "key", url: "", name: info.label }] },
  });
}

function plural(noun: string): string {
  return noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`;
}

function sourceFor(c: ConnectionRow): ProviderSource {
  if (!c.credentials || !parseSites(c.pendingSites).length) throw new IntegrationError("Connect your account first.", 409);
  const oauth = providerInfo(c.provider).auth === "oauth";
  return { connectionId: c.id, workspaceId: c.workspaceId, secrets: oauth ? {} : (openSecrets(c.credentials) ?? {}), sites: oauth ? parseSites(c.pendingSites) : [] };
}

export async function listScopesForLink(token: string): Promise<ConnectScopeGroup[]> {
  const c = await requireLiveConnection(token);
  const groups = new Map<string, ConnectScopeGroup>();
  for (const s of await ADAPTERS[c.provider].listScopes(sourceFor(c))) {
    const g = groups.get(s.groupId) ?? { id: s.groupId, name: s.groupName, scopes: [] };
    g.scopes.push({ id: s.id, name: s.name });
    groups.set(s.groupId, g);
  }
  return [...groups.values()];
}

/** The client picked what to sync: the connection goes live. Returns the connection id to sync. */
export async function chooseScopeForLink(token: string, input: { groupId: string; scopeId: string }): Promise<string> {
  const c = await requireLiveConnection(token);
  const info = providerInfo(c.provider);
  const adapter = ADAPTERS[c.provider];
  const source = sourceFor(c);
  const scope = (await adapter.listScopes(source)).find((s) => s.id === input.scopeId && s.groupId === input.groupId);
  if (!scope) throw new IntegrationError(`That ${info.scope} isn't visible to the account you connected with.`, 400);
  const account = await adapter.account(source, scope.groupId).catch(() => null);
  const site = source.sites.find((s) => s.id === scope.groupId);
  const same = { workspaceId: c.workspaceId, provider: c.provider, siteId: scope.groupId, scopeKey: scope.id };

  // Another connection of this business already syncing exactly this would make two boards fight.
  // Only this workspace's: whether another business uses it is not ours to say (§270). A feed's
  // address is its own, so two feeds on one site are two things.
  const comparable = c.provider !== "FEED";
  const clash = comparable
    ? await prisma.integrationConnection.findFirst({ where: { id: { not: c.id }, ...same, status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } }, select: { id: true } })
    : null;
  if (clash) throw new IntegrationError(`That ${info.scope} is already connected to Foundry elsewhere. Ask your contact to check.`, 409);

  await prisma.$transaction(async (tx) => {
    // The same thing, connected here before and switched off: take over its links, or every card
    // it made would come in a second time.
    const old = comparable ? await tx.integrationConnection.findMany({ where: { id: { not: c.id }, ...same, clientId: c.clientId, status: "DISCONNECTED" }, select: { id: true, sendChanges: true, config: true } }) : [];
    const oldIds = old.map((o) => o.id);
    if (oldIds.length) {
      // Cards that only ever followed the tool: two-way starts from today for them (§447).
      const oneWay = old.filter((o) => !o.sendChanges).map((o) => o.id);
      if (oneWay.length) await tx.integrationLink.updateMany({ where: { connectionId: { in: oneWay } }, data: { holds: Prisma.DbNull, localSeenAt: null } });
      await tx.integrationLink.updateMany({ where: { connectionId: { in: oldIds } }, data: { connectionId: c.id } });
      await tx.integrationReview.updateMany({ where: { connectionId: { in: oldIds } }, data: { connectionId: c.id } });
      await tx.integrationConnection.deleteMany({ where: { id: { in: oldIds } } });
    }
    await tx.integrationConnection.update({
      where: { id: c.id },
      data: {
        status: "CONNECTED",
        ...scopeColumns(scope, site),
        connectedByName: account,
        connectedAt: new Date(),
        pendingSites: [],
        lastSyncError: null,
        // The same table as before is read the same way as before.
        ...(!c.config && old[0]?.config ? { config: old[0].config } : {}),
        // Ask again, with this key and for this scope (§480).
        hookAskedAt: null,
        hookHeardAt: null,
        waitUntil: null,
        // Its number means something else on another site.
        ...(c.siteId !== scope.groupId ? { hookId: null } : {}),
        // The link is spent: reopening it shows "connected", and it can't approve a second account.
        connectExpiresAt: new Date(),
        // A different project starts from scratch; the same one carries on from where it was.
        ...(c.scopeKey && (c.scopeKey !== scope.id || c.siteId !== scope.groupId) ? { lastSyncedAt: null } : {}),
      },
    });
  });
  await recordAuditEntry({
    workspaceId: c.workspaceId,
    actorId: null,
    action: "integrations.connection.connected",
    target: c.clientId,
    metadata: { connectionId: c.id, provider: c.provider, site: scope.groupName, scope: scope.name, approvedBy: account },
  });
  return c.id;
}

function scopeColumns(scope: ProviderScope, site: JiraSite | undefined) {
  return { siteId: scope.groupId, siteName: scope.groupName, siteUrl: site?.url ?? scope.url, scopeKey: scope.id, scopeName: scope.name };
}
