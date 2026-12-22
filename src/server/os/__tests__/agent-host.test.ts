/**
 * Foundry OS remote agents (§231), the §430 fixes: revoking the phone ends its agent hosts and
 * pushes, and a session's idempotency key neither crosses workspaces nor turns a retry race into
 * a 500. (The host token's liveness check, osConnectionLive, is tested in auth.test.ts.)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  host: null as null | { id: string; userId: string; workspaceId: string; revokedAt: Date | null; actions?: unknown },
  connection: null as null | { workspaceId: string; revokedAt: Date | null },
  sessions: [] as Record<string, unknown>[],
  raceOnCreate: false,
  calls: [] as string[],
}));

vi.mock("@/lib/prisma", () => {
  const client: Record<string, unknown> = {
    osAgentHost: {
      findUnique: vi.fn(async () => db.host),
      findFirst: vi.fn(async () => db.host),
    },
    mcpConnection: {
      findUnique: vi.fn(async () => db.connection),
      findMany: vi.fn(async () => (db.connection ? [{ workspaceId: db.connection.workspaceId }] : [])),
      updateMany: vi.fn(async () => { db.calls.push("connection.revoke"); return { count: 1 }; }),
    },
    oAuthToken: { updateMany: vi.fn(async () => ({ count: 1 })) },
    osPushSubscription: { deleteMany: vi.fn(async (q: unknown) => { db.calls.push(`push.delete ${JSON.stringify(q)}`); return { count: 1 }; }) },
    osAgentSession: {
      findUnique: vi.fn(async ({ where }: { where: { userId_idempotencyKey: { userId: string; idempotencyKey: string } } }) => {
        const k = where.userId_idempotencyKey;
        return db.sessions.find((s) => s.userId === k.userId && s.idempotencyKey === k.idempotencyKey) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (db.raceOnCreate) {
          // Another request with the same key committed first.
          db.sessions.push({ ...data, id: "winner", state: "QUEUED", createdAt: new Date(), updatedAt: new Date(), result: null, approvalId: null });
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        const row = { ...data, id: "s-new", state: "QUEUED", createdAt: new Date(), updatedAt: new Date(), result: null, approvalId: null };
        db.sessions.push(row);
        return row;
      }),
    },
  };
  (client.osAgentHost as Record<string, unknown>).updateMany = vi.fn(async (q: unknown) => {
    db.calls.push(`host.revoke ${JSON.stringify(q)}`);
    return { count: 1 };
  });
  client.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(client));
  return { prisma: client };
});
vi.mock("@/server/os/push", () => ({ pushToOsUser: vi.fn(async () => 0) }));

import { createSession } from "@/server/os/agent";
import { OsIngestError } from "@/server/os/ingest";
import { FOUNDRY_OS_CLIENT_ID, revokeConnection } from "@/server/oauth";
import type { OsActor } from "@/server/os/auth";

const actor = { userId: "u1", workspaceId: "w1", user: {} } as unknown as OsActor;
const statusOf = (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof OsIngestError ? e.status : -1));

beforeEach(() => {
  db.host = { id: "h1", userId: "u1", workspaceId: "w1", revokedAt: null, actions: [{ id: "deploy" }] };
  db.connection = { workspaceId: "w1", revokedAt: null };
  db.sessions = [];
  db.raceOnCreate = false;
  db.calls = [];
});

describe("revoking the phone's connection", () => {
  it("revokes its agent hosts and deletes its push subscriptions in that workspace", async () => {
    await revokeConnection({ userId: "u1", oauthClientId: FOUNDRY_OS_CLIENT_ID });
    expect(db.calls.some((c) => c.startsWith("host.revoke") && c.includes('"userId":"u1"') && c.includes('"w1"'))).toBe(true);
    expect(db.calls.some((c) => c.startsWith("push.delete") && c.includes('"w1"'))).toBe(true);
  });

  it("leaves them alone when another client's connection is revoked", async () => {
    await revokeConnection({ userId: "u1", oauthClientId: "claude-desktop" });
    expect(db.calls.filter((c) => c.startsWith("host.") || c.startsWith("push."))).toEqual([]);
  });
});

describe("createSession's idempotency key", () => {
  const body = { idempotencyKey: "k1", hostId: "h1", action: "deploy", args: {} };

  it("refuses a key this person used in another workspace", async () => {
    db.sessions = [{ id: "s-other", userId: "u1", workspaceId: "w2", idempotencyKey: "k1" }];
    expect(await statusOf(createSession(actor, body))).toBe(409);
  });

  it("gives the loser of a create race the winner's session, not a 500", async () => {
    db.raceOnCreate = true;
    const res = await createSession(actor, body);
    expect(res.created).toBe(false);
    expect(res.session.id).toBe("winner");
  });
});
