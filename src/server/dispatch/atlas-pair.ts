import { workspaceHasModule, resolveWorkspaceModules } from "@/lib/workspace-modules";
import { prisma } from "@/lib/prisma";
import { encrypt, decrypt } from "@/lib/encryption";
import { isPlatformAdminUserId } from "@/server/platform/admin";
import { resolveMcpActor } from "@/server/mcp/auth";
import { isGitworkSlug } from "@/lib/workspace-identity";
import { appBase } from "@/server/connections/oauth-state";
import { validateAccessToken } from "@/server/oauth";
import { assertWithinRateLimit } from "@/server/rate-limit";
import { recordAuditEntry } from "@/server/audit-log";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { digest, json } from "@/server/dispatch/local-pilot";
import { check, exact, slug, type Dict } from "./atlas-contract";

const agentKey = "dispatch:work-relay";
const provider = "work-relay";
const product = "dispatch";
const service = "Memory Mac Work";
const code = /^[a-f0-9]{64}$/;
type Owner = { userId: string; workspaceId: string; membershipId: string };
type Binding = Owner & { registration: string; connection: string; worker: string };
const subjectOf = (o: Owner) =>
  digest(JSON.stringify(["atlas-v1", digest(o.workspaceId), o.userId]));
const fingerprint = (worker: string) => digest("work-device-v1:" + worker).slice(0, 12);
const storageKey = (workspaceId: string) => ({ workspaceId_agentKey: { workspaceId, agentKey } });

// Never fall back from explicit server configuration to a different machine.
export function pairedMode() {
  return [
    "ATLAS_ENABLED",
    "ATLAS_OWNER",
    "ATLAS_WORKSPACE",
    "ATLAS_ORIGIN",
    "ATLAS_WORKER_SHA256",
  ].every((k) => process.env[k] === undefined);
}
function origin() {
  const base = appBase();
  check(pairedMode() && process.env.ENCRYPTION_KEY && /^https:\/\/[a-z0-9.-]+$/.test(base));
  return base;
}
// The native report is available in this workspace without enrolling a machine.
// Explicit overrides and the off switch cannot take this path.
export async function nativeConfig(workspaceId: string) {
  const base = appBase();
  check(pairedMode() && /^https:\/\/[a-z0-9.-]+$/.test(base));
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      slug: true,
      modulesRestricted: true,
      enabledModules: true,
      disabledModules: true,
    },
  });
  check(
    ws &&
      ws.id === workspaceId &&
      isGitworkSlug(ws.slug) &&
      workspaceHasModule("clients", resolveWorkspaceModules(ws)),
  );
  return { workspaceId, origin: base, userId: "", worker: "", subject: "" };
}

async function workspace(workspaceId: string) {
  origin();
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, slug: true, mcpEnabled: true },
  });
  check(ws?.mcpEnabled && ws.id === workspaceId && isGitworkSlug(ws.slug));
  return ws.id;
}
async function owner(userId: string, workspaceId: string): Promise<Owner> {
  const u = await resolveMcpActor(userId, workspaceId);
  check(
    u &&
      u.id === userId &&
      u.workspaceId === workspaceId &&
      !u.previewedBy &&
      !u.supportGrantId &&
      u.role === "SUPER_ADMIN" &&
      (await isPlatformAdminUserId(userId)),
  );
  return { userId, workspaceId, membershipId: u.membershipId };
}
async function link(o: Owner, registration: string) {
  const c = await prisma.mcpConnection.findUnique({
    where: { userId_oauthClientId: { userId: o.userId, oauthClientId: registration } },
    select: {
      id: true,
      workspaceId: true,
      revokedAt: true,
      client: { select: { clientName: true, redirectUris: true } },
    },
  });
  check(
    c &&
      !c.revokedAt &&
      c.workspaceId === o.workspaceId &&
      c.client.clientName === service &&
      c.client.redirectUris.length === 1 &&
      /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/foundry$/.test(c.client.redirectUris[0]),
  );
  return c.id;
}
function unseal(value: unknown): Binding {
  check(typeof value === "string");
  const b: unknown = JSON.parse(decrypt(value));
  exact(b, "workspaceId userId membershipId registration connection worker");
  const { workspaceId, userId, membershipId, registration, connection, worker } = b;
  slug(userId);
  slug(workspaceId);
  slug(membershipId);
  slug(registration);
  slug(connection);
  check(
    typeof worker === "string" &&
      code.test(worker) &&
      worker !== process.env.DISPATCH_PILOT_WORKER_SHA256,
  );
  return { workspaceId, userId, membershipId, registration, connection, worker };
}
function bound(b: Binding, o: Owner) {
  check(
    b.workspaceId === o.workspaceId && b.userId === o.userId && b.membershipId === o.membershipId,
  );
}
const load = (workspaceId: string) =>
  prisma.agentConfig.findUnique({
    where: storageKey(workspaceId),
    select: { id: true, enabled: true, product: true, configJson: true, updatedAt: true },
  });
async function active(workspaceId: string) {
  const row = await load(workspaceId);
  check(row?.enabled && row.product === product);
  const b = unseal(row.configJson);
  check(b.workspaceId === workspaceId);
  return b;
}
function config(b: Binding) {
  return {
    userId: b.userId,
    workspaceId: b.workspaceId,
    worker: b.worker,
    subject: subjectOf(b),
    origin: origin(),
  };
}
export async function pairedConfig(workspaceId: string) {
  await workspace(workspaceId);
  const b = await active(workspaceId);
  bound(b, await owner(b.userId, workspaceId));
  check(b.connection === (await link(b, b.registration)));
  return config(b);
}

// The existing OAuth identity may only request a link, never approve one.
// Processing additionally requires a human-approved device key and the same live registration.
export async function canUseWorkConnection(req: Request) {
  check(
    !req.headers.has("cookie") && !req.headers.has("origin") && !req.headers.has("x-view-as-user"),
  );
  const raw = /^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  check(raw);
  const identity = await validateAccessToken(raw);
  check(identity && identity.scope.length === 1 && identity.scope[0] === "mcp");
  const registered = await prisma.mcpConnection.findUnique({
    where: {
      userId_oauthClientId: { userId: identity.user.id, oauthClientId: identity.oauthClientId },
    },
    select: { workspaceId: true, revokedAt: true },
  });
  check(registered && !registered.revokedAt);
  const o = await owner(identity.user.id, await workspace(registered.workspaceId));
  const registration = identity.oauthClientId;
  const connection = await link(o, registration);
  return { ...o, registration, connection };
}
type Connector = Awaited<ReturnType<typeof canUseWorkConnection>>;
export async function requestLink(o: Connector, input: Dict) {
  exact(input, "action worker subject");
  const { worker } = input;
  check(
    input.action === "request" &&
      input.subject === subjectOf(o) &&
      typeof worker === "string" &&
      code.test(worker) &&
      worker !== process.env.DISPATCH_PILOT_WORKER_SHA256,
  );
  await assertWithinRateLimit({ bucket: "work-link:" + subjectOf(o), max: 5, windowMs: 600000 });
  const current = await load(o.workspaceId);
  if (current) {
    const b = await active(o.workspaceId);
    bound(b, o);
    check(
      b.connection === o.connection && b.registration === o.registration && worker === b.worker,
    );
    return json({ state: "linked", fingerprint: fingerprint(worker) });
  }
  const now = new Date();
  const where = { provider, workspaceId: o.workspaceId, userId: o.userId };
  await prisma.oAuthConnectState.deleteMany({ where: { ...where, expiresAt: { lte: now } } });
  const id = provider + "-" + subjectOf(o);
  // A simultaneous request cannot displace the one the operator is looking at.
  const pending = await prisma.oAuthConnectState.upsert({
    where: { id },
    update: {},
    create: {
      ...where,
      id,
      stateHash: worker,
      payload: encrypt(JSON.stringify({ ...o, worker })),
      expiresAt: new Date(+now + 600000),
    },
    select: { stateHash: true, expiresAt: true },
  });
  check(pending.stateHash === worker && pending.expiresAt > now);
  return json({ state: "pending", fingerprint: fingerprint(worker) });
}
export async function machineConfig(o: Connector) {
  const b = await active(o.workspaceId);
  bound(b, o);
  check(o.connection === b.connection && o.registration === b.registration);
  return config(b);
}

// Only the same account in a real, same-origin web session can confirm or remove a device.
export async function pairing(req: Request, user: EffectiveUser, input: Dict) {
  check(
    req.headers.get("origin") === origin() &&
      req.headers.get("sec-fetch-site") === "same-origin" &&
      !req.headers.has("authorization") &&
      !req.headers.has("x-view-as-user") &&
      !user.previewedBy &&
      !user.supportGrantId &&
      user.role === "SUPER_ADMIN" &&
      user.workspaceId === (await workspace(user.workspaceId)),
  );
  const o = await owner(user.id, user.workspaceId);
  check(o.membershipId === user.membershipId);
  const { workspaceId, userId } = o;
  const current = await load(workspaceId);
  const common = { provider, workspaceId, userId };
  const { action } = input;
  check(action === "status" || action === "confirm" || action === "disconnect");
  exact(input, action === "status" ? "action" : "action fingerprint");
  if (current) {
    const b = unseal(current.configJson);
    bound(b, o);
    const mark = fingerprint(b.worker);
    if (action === "status") return json({ state: "linked", fingerprint: mark });
    check(action === "disconnect" && current.product === product && mark === input.fingerprint);
    const removed = await prisma.agentConfig.deleteMany({
      where: { workspaceId, agentKey, product, id: current.id, updatedAt: current.updatedAt },
    });
    check(removed.count === 1);
    await prisma.oAuthConnectState.deleteMany({ where: common });
    await prisma.dispatchPilotSlot.deleteMany({ where: { workspaceId, worker: b.worker } });
    await recordAuditEntry({
      workspaceId,
      actorId: userId,
      action: "settings.dispatch.updated",
      target: agentKey,
      metadata: { connected: false },
    });
    return json({ state: "idle" });
  }
  const pending = await prisma.oAuthConnectState.findFirst({
    where: { ...common, expiresAt: { gt: new Date() } },
  });
  if (!pending) {
    check(action === "status");
    return json({ state: "idle" });
  }
  const b = unseal(pending.payload);
  bound(b, o);
  check(b.worker === pending.stateHash && b.connection === (await link(o, b.registration)));
  const mark = fingerprint(b.worker);
  if (action === "status") return json({ state: "pending", fingerprint: mark });
  check(action === "confirm" && input.fingerprint === mark);
  const spent = await prisma.oAuthConnectState.deleteMany({
    where: { ...common, id: pending.id, stateHash: b.worker, expiresAt: { gt: new Date() } },
  });
  check(spent.count === 1);
  await prisma.agentConfig.create({
    data: { workspaceId, agentKey, product, enabled: true, configJson: encrypt(JSON.stringify(b)) },
  });
  await recordAuditEntry({
    workspaceId,
    actorId: userId,
    action: "settings.dispatch.updated",
    target: agentKey,
    metadata: { connected: true },
  });
  return json({ state: "linked", fingerprint: mark });
}
