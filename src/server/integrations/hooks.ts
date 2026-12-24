/**
 * Being told of changes as they happen (CLAUDE.md §480), so a move on the client's board shows on
 * ours in seconds rather than at the next five-minute check. That check still runs: a notification
 * that's lost, refused or never sent only means waiting for it.
 *
 *   askToBeTold    asks the tool, with the connection's own key. Only for a connection that sends
 *                  changes: one that doesn't has promised the client nothing in their tool is touched.
 *   receiveHook    a call arrives. All it can do is name items to look at; what they say is read
 *                  from the tool, so a forged one could at worst make us look at something twice.
 *   stopBeingTold  before the key is thrown away.
 */

import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/encryption";
import { prop, text } from "@/lib/integrations/item";
import type { IntegrationProviderId } from "@/lib/integrations/providers";
import { ADAPTERS } from "@/server/integrations/adapters";
import type { WriteContext } from "@/server/integrations/adapters/types";
import { openSecrets } from "@/server/integrations/credentials";
import { NUDGE_AFRESH, NUDGE_ALL } from "@/server/integrations/engine";
import { hashToken, looksLikeToken, newToken } from "@/server/integrations/tokens";
import { appBase, hookUrl } from "@/server/integrations/urls";
import { assertWithinRateLimit } from "@/server/rate-limit";
import { workspaceRefusal } from "@/server/workspaces/gate";

/** Jira's last thirty days and some tools give up on an address that failed, so ask afresh weekly. */
export const HOOK_RENEW_DAYS = 7;
export const HOOK_MAX_BYTES = 10 * 1024 * 1024;
/** Jira takes one address for the whole app. */
const SHARED = "jira";
const HEARD_EVERY_MS = 86_400_000;

export const HOOK_PROVIDERS = Object.values(ADAPTERS).filter((a) => a.hooks).map((a) => a.provider);

/** They only call a public https address, which a laptop isn't. */
export function hooksPossible(): boolean {
  return appBase().startsWith("https://");
}

type Connection = NonNullable<Awaited<ReturnType<typeof prisma.integrationConnection.findUnique>>>;

export function contextFor(c: Connection): WriteContext {
  return {
    connectionId: c.id,
    workspaceId: c.workspaceId,
    secrets: openSecrets(c.credentials) ?? {},
    sites: c.siteId && c.siteUrl ? [{ id: c.siteId, url: c.siteUrl, name: c.siteName ?? c.siteUrl }] : [],
    siteId: c.siteId,
    scopeKey: c.scopeKey ?? "",
    config: c.config,
  };
}

/** Best effort: a tool that won't let go is left calling an address that answers "gone". */
async function letGo(c: Connection): Promise<void> {
  const { hooks } = ADAPTERS[c.provider];
  if (!hooks || !c.hookId || !c.credentials) return;
  await hooks.unsubscribe(contextFor(c), c.hookId).catch((err: unknown) => console.warn("[integrations] couldn't cancel a notification", { id: c.id, error: (err as Error).message }));
}

/** Ask, or ask again. False when the tool or the key won't have it: the regular check carries on. */
export async function askToBeTold(connectionId: string): Promise<boolean> {
  const c = await prisma.integrationConnection.findUnique({ where: { id: connectionId } });
  const hooks = c && ADAPTERS[c.provider].hooks;
  if (!c || !hooks || c.status !== "CONNECTED" || !c.sendChanges || !c.scopeKey || !hooksPossible()) return false;
  const [key, secret] = [newToken(), newToken()];
  const hookKeyHash = hashToken(key);
  // In place before we ask: some call the address, or hand over a secret, before they answer. In
  // one step with claiming it, so two can't both ask, and nobody can disconnect in between.
  const mine = await prisma.integrationConnection.updateMany({
    where: { id: c.id, hookAskedAt: c.hookAskedAt, status: "CONNECTED", sendChanges: true },
    data: { hookAskedAt: new Date(), hookId: null, hookKeyHash, hookSecret: hooks.handshake ? null : encrypt(secret), hookError: null },
  });
  if (!mine.count) return false;
  await letGo(c);
  const still = { id: c.id, hookKeyHash };
  try {
    const made = await hooks.subscribe(contextFor(c), hookUrl(hooks.shared ? SHARED : key), secret);
    const kept = await prisma.integrationConnection.updateMany({ where: still, data: { hookId: made.id, ...(made.secret ? { hookSecret: encrypt(made.secret) } : {}) } });
    // Disconnected while we were asking.
    if (!kept.count) await letGo({ ...c, hookId: made.id });
    return kept.count > 0;
  } catch (err) {
    await prisma.integrationConnection.updateMany({ where: still, data: { hookKeyHash: null, hookSecret: null, hookError: (err as Error).message.slice(0, 500), ...(passing(err) ? { hookAskedAt: new Date(Date.now() - HOOK_RENEW_DAYS * 86_400_000 + 3_600_000) } : {}) } });
    return false;
  }
}

/** A bad moment rather than a no: worth asking again in an hour, not a week. */
const passing = (err: unknown): boolean => ((err as { status?: number }).status ?? 500) >= 500 || (err as { status?: number }).status === 429;

/** Not asked again until sending is switched on, or somebody reconnects: both clear hookAskedAt. */
export async function stopBeingTold(where: { id: string; workspaceId: string; clientId: string }): Promise<void> {
  const c = await prisma.integrationConnection.findFirst({ where });
  if (!c || !ADAPTERS[c.provider].hooks) return;
  await letGo(c);
  await prisma.integrationConnection.updateMany({ where, data: { hookId: null, hookKeyHash: null, hookSecret: null, hookAskedAt: new Date(), hookError: null, hookHeardAt: null } });
}

export interface HookReply {
  status: number;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** Connections with something to look at now. */
  look: string[];
}
/** The answer that makes a tool stop: several take their notification down themselves on seeing it. */
const GONE: HookReply = { status: 410, look: [] };
const REFUSED: HookReply = { status: 403, look: [] };
const THANKS: HookReply = { status: 200, look: [] };

function parsed(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/** Whether an address is one of ours and in use. Trello asks before it will use it. */
export async function hookInUse(key: string): Promise<boolean> {
  if (key === SHARED) return true;
  return looksLikeToken(key) && (await prisma.integrationConnection.count({ where: { hookKeyHash: hashToken(key), status: "CONNECTED" } })) > 0;
}

/** Whose a call to the shared address is: the ids are only unique on one site, so that must match too. */
async function sharedConnections(provider: IntegrationProviderId, payload: unknown): Promise<Connection[]> {
  const { ids, from } = ADAPTERS[provider].hooks!.shared!(payload);
  if (!ids.length || !from) return [];
  const found = await prisma.integrationConnection.findMany({ where: { provider, status: "CONNECTED", hookId: { in: ids.slice(0, 50) } } });
  return found.filter((c) => (c.siteUrl && from.startsWith(`${c.siteUrl.replace(/\/+$/, "")}/`)) || (c.siteId && from.includes(`/ex/jira/${c.siteId}/`)));
}

export async function receiveHook(key: string, headers: Headers, body: string): Promise<HookReply> {
  const payload = parsed(body);
  let found: Connection[];
  if (key === SHARED) {
    if (!ADAPTERS.JIRA.hooks?.genuine?.({ headers, body, secret: null })) return REFUSED;
    found = await sharedConnections("JIRA", payload);
  } else {
    const c = looksLikeToken(key) ? await prisma.integrationConnection.findFirst({ where: { hookKeyHash: hashToken(key), status: "CONNECTED" } }) : null;
    if (!c) return GONE;
    const hooks = ADAPTERS[c.provider].hooks;
    if (!hooks) return GONE;
    const offered = hooks.handshake ? headers.get(hooks.handshake) : null;
    if (offered) {
      // Once, and only while we're asking: afterwards it would be somebody swapping the secret.
      if (c.hookId || c.hookSecret || offered.length > 500) return REFUSED;
      const taken = await prisma.integrationConnection.updateMany({ where: { id: c.id, hookId: null, hookSecret: null }, data: { hookSecret: encrypt(offered) } });
      return taken.count ? { status: 200, headers: { [hooks.handshake!]: offered }, look: [] } : REFUSED;
    }
    // monday.com's "is this yours?", asked before it will use an address.
    const challenge = c.provider === "MONDAY" ? text(prop(payload, "challenge"), 500) : null;
    if (challenge) return { status: 200, body: { challenge }, look: [] };
    if (hooks.genuine && !hooks.genuine({ headers, body, secret: c.hookSecret ? decrypt(c.hookSecret) : null })) return REFUSED;
    found = [c];
  }

  const look: string[] = [];
  for (const c of found) {
    // Taken with thanks and dropped. An error would have the tool give up on the address.
    if (await workspaceRefusal(c.workspaceId, "write")) continue;
    if (!c.hookHeardAt || Date.now() - c.hookHeardAt.getTime() > HEARD_EVERY_MS) await prisma.integrationConnection.updateMany({ where: { id: c.id }, data: { hookHeardAt: new Date() } });
    let about = ADAPTERS[c.provider].hooks!.about(payload);
    if (!about.length) continue;
    try {
      await assertWithinRateLimit({ bucket: `integration-hook:${c.id}`, max: 300, windowMs: 60_000 });
    } catch {
      // A board being reorganised. One look at everything covers however many more there are.
      if (typeof about !== "string") about = "all";
    }
    const whole = about === "all" ? NUDGE_ALL : about === "afresh" ? NUDGE_AFRESH : null;
    if (whole && (await prisma.integrationNudge.count({ where: { connectionId: c.id, externalId: whole } }))) continue;
    const refs = typeof about === "string" ? [{ id: whole!, key: null }] : [...new Map(about.map((r) => [r.id, r])).values()].slice(0, 200);
    await prisma.integrationNudge.createMany({ data: refs.map((r) => ({ connectionId: c.id, externalId: r.id, externalKey: r.key })) });
    look.push(c.id);
  }
  return { ...THANKS, look };
}
