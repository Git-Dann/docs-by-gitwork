// Foundry OS remote agents (§231): the production relay for contract v1
// (Git-Dann/foundry-os-android docs/api/foundry-os-agent-v1.md), replacing the dev relay.
//
// Two credentials, never interchangeable:
//   - the phone's "os" OAuth token (device routes), scoped to its user and workspace;
//   - a per-host token (host routes), issued from the phone, stored only as a hash, revocable.
// A host only ever sees its own sessions. Foundry runs nothing; it carries requests, approvals
// and results. Approvals expire after 10 minutes; expiry counts as deny.

import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { pushToOsUser } from "@/server/os/push";

const APPROVAL_TTL_MS = 10 * 60_000;
const HOST_STALE_MS = 60_000;
const MAX_TEXT = 8 * 1024;
const MAX_EVENTS = 200;
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
const RISKS = ["LOW", "SENSITIVE", "DESTRUCTIVE"];
const HOST_PREFIX = "foundry_ah_";

const hashToken = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const clip = (s: unknown) => (typeof s === "string" ? s.slice(0, MAX_TEXT) : null);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const risk = (v: unknown) => (RISKS.includes(v as string) ? (v as string) : "SENSITIVE");

type Event = { at: number; type: string; message: string | null };
type Action = { id: string; description: string; risk: string; params: { name: string; maxLength: number }[] };
export type AgentHostActor = { hostId: string; userId: string; workspaceId: string };

// ── host credentials ───────────────────────────────────────────────────────

export async function issueHost(actor: OsActor, name: string) {
  const token = `${HOST_PREFIX}${randomBytes(32).toString("base64url")}`;
  const host = await prisma.osAgentHost.create({
    data: { workspaceId: actor.workspaceId, userId: actor.userId, name: name.trim().slice(0, 100), tokenHash: hashToken(token) },
    select: { id: true, name: true },
  });
  return { hostId: host.id, name: host.name, token };
}

export async function revokeHost(actor: OsActor, hostId: string) {
  const res = await prisma.osAgentHost.updateMany({
    where: { id: hostId, userId: actor.userId, workspaceId: actor.workspaceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (res.count !== 1) throw new OsIngestError("Unknown host.", 404);
  return { revoked: true };
}

export async function validateHostBearer(req: Request): Promise<AgentHostActor | null> {
  const header = req.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token.startsWith(HOST_PREFIX)) return null;
  const host = await prisma.osAgentHost.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, workspaceId: true, revokedAt: true },
  });
  if (!host || host.revokedAt) return null;
  return { hostId: host.id, userId: host.userId, workspaceId: host.workspaceId };
}

// ── shared views ───────────────────────────────────────────────────────────

type SessionRow = Prisma.OsAgentSessionGetPayload<object>;

// The contract's times are epoch milliseconds (the dev relay and the phone use numbers), so every
// Date is converted on the way out rather than serialised as an ISO string.

async function sessionView(s: SessionRow) {
  const a = s.approvalId ? await prisma.osAgentApproval.findUnique({ where: { id: s.approvalId } }) : null;
  return sessionWire(s, a ? approvalView(a) : null);
}

function sessionWire(s: SessionRow, pendingApproval: ReturnType<typeof approvalView> | null) {
  return {
    id: s.id, hostId: s.hostId, action: s.action, args: s.args, state: s.state,
    createdAt: s.createdAt.getTime(), updatedAt: s.updatedAt.getTime(),
    events: s.events, result: s.result, pendingApproval,
  };
}

function approvalView(a: Prisma.OsAgentApprovalGetPayload<object>) {
  const expired = a.decision === "PENDING" && a.expiresAt.getTime() < Date.now();
  return {
    id: a.id, sessionId: a.sessionId, summary: a.summary, detail: a.detail, risk: a.risk,
    decision: expired ? "EXPIRED" : a.decision,
    requestedAt: a.createdAt.getTime(), expiresAt: a.expiresAt.getTime(), decidedAt: a.decidedAt?.getTime() ?? null,
  };
}

function withEvent(events: Prisma.JsonValue, type: string, message: unknown): Event[] {
  const list = (Array.isArray(events) ? events : []) as unknown as Event[];
  return [...list, { at: Date.now(), type, message: clip(message) }].slice(-MAX_EVENTS);
}

// ── device (phone) ─────────────────────────────────────────────────────────

export async function listHosts(actor: OsActor) {
  const hosts = await prisma.osAgentHost.findMany({
    where: { userId: actor.userId, workspaceId: actor.workspaceId, revokedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, actions: true, lastSeenAt: true },
  });
  return hosts.map((h) => ({
    hostId: h.id, name: h.name, actions: h.actions, lastSeenAt: h.lastSeenAt?.getTime() ?? 0,
    online: !!h.lastSeenAt && Date.now() - h.lastSeenAt.getTime() < HOST_STALE_MS,
  }));
}

/**
 * The session this person already made under this key, or null. The key is unique per person,
 * not per workspace, so one made in another workspace is refused like createOrResumeUpload does
 * (§430): it used to be returned to the caller whatever workspace it was in.
 */
async function existingSession(actor: OsActor, idempotencyKey: string) {
  const existing = await prisma.osAgentSession.findUnique({ where: { userId_idempotencyKey: { userId: actor.userId, idempotencyKey } } });
  if (existing && existing.workspaceId !== actor.workspaceId) {
    throw new OsIngestError("This idempotencyKey is in use in another workspace.", 409);
  }
  return existing;
}

export async function createSession(actor: OsActor, b: { idempotencyKey: string; hostId: string; action: string; args: Record<string, string> }) {
  const existing = await existingSession(actor, b.idempotencyKey);
  if (existing) return { created: false, session: await sessionView(existing) };
  const host = await prisma.osAgentHost.findFirst({ where: { id: b.hostId, userId: actor.userId, workspaceId: actor.workspaceId, revokedAt: null } });
  if (!host) throw new OsIngestError("Unknown host.", 404);
  const actions = (host.actions ?? []) as unknown as Action[];
  if (!actions.some((a) => a.id === b.action)) throw new OsIngestError("That host does not offer this action.", 422);
  let s: SessionRow;
  try {
    s = await prisma.osAgentSession.create({
      data: {
        workspaceId: actor.workspaceId, userId: actor.userId, hostId: host.id, idempotencyKey: b.idempotencyKey,
        action: b.action, args: b.args, events: withEvent([], "QUEUED", `Queued ${b.action}`) as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    // Two creates racing on one key (a phone retry): the loser gets the winner's session, not a
    // 500 (§430).
    if ((err as { code?: string }).code !== "P2002") throw err;
    const winner = await existingSession(actor, b.idempotencyKey);
    if (!winner) throw err;
    return { created: false, reason: "replayed" as const, session: await sessionView(winner) };
  }
  return { created: true, session: await sessionView(s) };
}

async function ownSession(actor: OsActor, id: string) {
  const s = await prisma.osAgentSession.findFirst({ where: { id, userId: actor.userId, workspaceId: actor.workspaceId } });
  if (!s) throw new OsIngestError("Unknown session.", 404);
  return s;
}

export async function getSession(actor: OsActor, id: string) {
  return sessionView(await ownSession(actor, id));
}

export async function cancelSession(actor: OsActor, id: string) {
  const s = await ownSession(actor, id);
  if (TERMINAL.has(s.state)) return sessionView(s);
  if (s.approvalId) await prisma.osAgentApproval.updateMany({ where: { id: s.approvalId, decision: "PENDING" }, data: { decision: "DENIED", decidedAt: new Date() } });
  const updated = await prisma.osAgentSession.update({
    where: { id },
    data: { state: "CANCELLED", events: withEvent(s.events, "CANCELLED", "Cancelled on device") as unknown as Prisma.InputJsonValue },
  });
  return sessionView(updated);
}

export async function decide(actor: OsActor, approvalId: string, decision: "APPROVE" | "DENY") {
  const a = await prisma.osAgentApproval.findUnique({ where: { id: approvalId } });
  const s = a ? await prisma.osAgentSession.findFirst({ where: { id: a.sessionId, userId: actor.userId, workspaceId: actor.workspaceId } }) : null;
  if (!a || !s) throw new OsIngestError("Unknown approval.", 404);
  const next = decision === "APPROVE" ? "APPROVED" : "DENIED";
  // Single use, and only while live: a compare-and-set on PENDING + not expired.
  const set = await prisma.osAgentApproval.updateMany({
    where: { id: approvalId, decision: "PENDING", expiresAt: { gt: new Date() } },
    data: { decision: next, decidedAt: new Date() },
  });
  if (set.count !== 1) throw new OsIngestError(`Approval already ${approvalView(a).decision}.`, 409);
  await prisma.osAgentSession.update({
    where: { id: s.id },
    data: {
      events: withEvent(s.events, next, next === "APPROVED" ? "Approved on device" : "Denied on device") as unknown as Prisma.InputJsonValue,
      ...(next === "DENIED" ? { state: "CANCELLED", approvalId: null } : {}),
    },
  });
  return approvalView((await prisma.osAgentApproval.findUnique({ where: { id: approvalId } }))!);
}

// ── host ───────────────────────────────────────────────────────────────────

export async function heartbeat(host: AgentHostActor, b: { name?: unknown; actions?: unknown }) {
  if (!Array.isArray(b.actions)) throw new OsIngestError("actions is required.", 400);
  const actions: Action[] = b.actions.slice(0, 50).map((a: Record<string, unknown>) => ({
    id: String(a?.id ?? "").slice(0, 64),
    description: String(a?.description ?? "").slice(0, 300),
    risk: risk(a?.risk),
    params: Array.isArray(a?.params)
      ? (a.params as Record<string, unknown>[]).slice(0, 10).map((p) => ({ name: String(p?.name ?? "").slice(0, 40), maxLength: Number(p?.maxLength) || 0 }))
      : [],
  })).filter((a) => a.id);
  await prisma.osAgentHost.update({
    where: { id: host.hostId },
    data: { actions: actions as unknown as Prisma.InputJsonValue, lastSeenAt: new Date(), ...(str(b.name, 100) ? { name: b.name } : {}) },
  });
  return { ok: true, hostId: host.hostId };
}

export async function nextSession(host: AgentHostActor) {
  await prisma.osAgentHost.update({ where: { id: host.hostId }, data: { lastSeenAt: new Date() } });
  for (let tries = 0; tries < 3; tries++) {
    const s = await prisma.osAgentSession.findFirst({ where: { hostId: host.hostId, state: "QUEUED" }, orderBy: { createdAt: "asc" } });
    if (!s) return null;
    const taken = await prisma.osAgentSession.updateMany({
      where: { id: s.id, state: "QUEUED" },
      data: { state: "WORKING", events: withEvent(s.events, "CLAIMED", "Picked up by host") as unknown as Prisma.InputJsonValue },
    });
    if (taken.count === 1) return sessionWire({ ...s, state: "WORKING" }, null);
  }
  return null;
}

async function hostSession(host: AgentHostActor, id: string) {
  const s = await prisma.osAgentSession.findFirst({ where: { id, hostId: host.hostId } });
  if (!s) throw new OsIngestError("Unknown session.", 404);
  return s;
}

export async function hostEvent(host: AgentHostActor, id: string, b: Record<string, unknown>) {
  const s = await hostSession(host, id);
  if (TERMINAL.has(s.state)) throw new OsIngestError("Session is finished.", 409);
  if (b.type === "APPROVAL_REQUEST") {
    if (!str(b.summary, 300) || !str(b.detail, MAX_TEXT)) throw new OsIngestError("summary and detail are required.", 400);
    const a = await prisma.osAgentApproval.create({
      data: { sessionId: id, summary: b.summary, detail: b.detail, risk: risk(b.risk), expiresAt: new Date(Date.now() + APPROVAL_TTL_MS) },
    });
    await prisma.osAgentSession.update({
      where: { id },
      data: { approvalId: a.id, state: "WAITING_FOR_APPROVAL", events: withEvent(s.events, "APPROVAL_REQUEST", b.summary) as unknown as Prisma.InputJsonValue },
    });
    await pushToOsUser(host.userId, host.workspaceId, { type: "approval_needed", id, title: b.summary as string });
    return { status: 201, body: approvalView(a) };
  }
  if (b.type === "PROGRESS") {
    await prisma.osAgentSession.update({ where: { id }, data: { state: "WORKING", approvalId: null, events: withEvent(s.events, "PROGRESS", b.message) as unknown as Prisma.InputJsonValue } });
    return { status: 200, body: { ok: true } };
  }
  if (b.type === "COMPLETED" || b.type === "FAILED") {
    await prisma.osAgentSession.update({
      where: { id },
      data: {
        state: b.type,
        approvalId: null,
        result: { exitCode: Number.isInteger(b.exitCode) ? (b.exitCode as number) : null, output: clip(b.output) ?? "", truncated: !!b.truncated },
        events: withEvent(s.events, b.type, b.message) as unknown as Prisma.InputJsonValue,
      },
    });
    return { status: 200, body: { ok: true } };
  }
  throw new OsIngestError("type must be APPROVAL_REQUEST, PROGRESS, COMPLETED or FAILED.", 400);
}

export async function hostApproval(host: AgentHostActor, approvalId: string) {
  const a = await prisma.osAgentApproval.findUnique({ where: { id: approvalId } });
  const s = a ? await prisma.osAgentSession.findFirst({ where: { id: a.sessionId, hostId: host.hostId }, select: { state: true } }) : null;
  if (!a || !s) throw new OsIngestError("Unknown approval.", 404);
  return { ...approvalView(a), sessionState: s.state };
}
