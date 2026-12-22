/**
 * Foundry OS push (§232): the parts that guard a client-chosen URL and keep sends best-effort.
 * Encryption is real (`web-push` with a fresh P-256 key), so the request shape is what a
 * UnifiedPush distributor receives.
 */
import { createECDH, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  subs: [] as { id: string; endpoint: string; p256dh: string; auth: string }[],
  updates: [] as { id: string; data: Record<string, unknown> }[],
  upserts: 0,
  member: true,
}));
const net = vi.hoisted(() => ({ status: 201, calls: [] as { url: string; init: RequestInit; opts: unknown }[], rejectHost: false }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceMember: { findFirst: vi.fn(async () => (db.member ? { userId: "u" } : null)) },
    osPushSubscription: {
      findMany: vi.fn(async (q: { skip?: number }) => (q.skip ? [] : db.subs)),
      upsert: vi.fn(async () => { db.upserts += 1; return {}; }),
      update: vi.fn(async (q: { where: { id: string }; data: Record<string, unknown> }) => { db.updates.push({ id: q.where.id, data: q.data }); return {}; }),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
  },
}));
vi.mock("@/server/pulse-lite/url-guard", () => ({
  assertScannableUrl: vi.fn(async (u: string) => {
    if (net.rejectHost) throw new Error("private");
    return { url: u, hostname: new URL(u).hostname, addresses: ["203.0.113.5"] };
  }),
  fetchScannableUrl: vi.fn(async (url: string, init: RequestInit, _d: unknown, opts: unknown) => {
    net.calls.push({ url, init, opts });
    return new Response(null, { status: net.status });
  }),
}));

import { pushToOsUser, registerPush } from "@/server/os/push";
import { OsIngestError } from "@/server/os/ingest";
import type { OsActor } from "@/server/os/auth";

const actor = { userId: "u", workspaceId: "w" } as unknown as OsActor;
const b64 = (b: Buffer) => b.toString("base64url");
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const keys = { p256dh: b64(ecdh.getPublicKey()), auth: b64(randomBytes(16)) };
const statusOf = (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof OsIngestError ? e.status : -1));

beforeEach(() => {
  db.subs = [];
  db.updates = [];
  db.upserts = 0;
  db.member = true;
  net.calls = [];
  net.status = 201;
  net.rejectHost = false;
});

describe("registerPush", () => {
  it("refuses plain http and addresses the SSRF guard rejects", async () => {
    expect(await statusOf(registerPush(actor, { endpoint: "http://ntfy.example/up", ...keys }))).toBe(400);
    net.rejectHost = true;
    expect(await statusOf(registerPush(actor, { endpoint: "https://10.0.0.1/up", ...keys }))).toBe(400);
    expect(db.upserts).toBe(0);
  });

  it("stores a public https endpoint", async () => {
    expect(await statusOf(registerPush(actor, { endpoint: "https://ntfy.example/up", ...keys }))).toBe(0);
    expect(db.upserts).toBe(1);
  });
});

describe("pushToOsUser", () => {
  it("sends an encrypted body through the guard without following redirects", async () => {
    db.subs = [{ id: "s1", endpoint: "https://ntfy.example/up", ...keys }];
    const sent = await pushToOsUser("u", "w", { type: "meeting_ready", id: "m1", title: "Kick-off" });
    expect(sent).toBe(1);
    const [call] = net.calls;
    expect(call.opts).toEqual({ followRedirects: false });
    const headers = call.init.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(Buffer.from(call.init.body as Uint8Array).includes(Buffer.from("Kick-off"))).toBe(false);
  });

  it("marks a gone subscription dead and never throws", async () => {
    db.subs = [{ id: "s1", endpoint: "https://ntfy.example/up", ...keys }];
    net.status = 410;
    expect(await pushToOsUser("u", "w", { type: "approval_needed", id: "a1", title: "Deploy" })).toBe(0);
    expect(db.updates[0]).toMatchObject({ id: "s1", data: { failedAt: expect.any(Date) } });
  });

  it("sends nothing to someone who is no longer an active member (§430)", async () => {
    db.subs = [{ id: "s1", endpoint: "https://ntfy.example/up", ...keys }];
    db.member = false;
    expect(await pushToOsUser("u", "w", { type: "meeting_ready", id: "m1", title: "Kick-off" })).toBe(0);
    expect(net.calls).toHaveLength(0);
  });
});
