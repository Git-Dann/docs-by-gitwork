// @vitest-environment node
/**
 * Reconnect alerts (CLAUDE.md §424): a business's broken Slack or GitHub is found by the daily
 * check, its Super Admins are told once, not again while it stays broken, and once more if it is
 * reconnected and breaks again. Gitwork is never checked or alerted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const { db, GITWORK, ACME } = vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  return {
    GITWORK: "ws_gitwork",
    ACME: "ws_acme",
    db: { connections: [] as Row[], workspaces: [] as Row[], members: [] as Row[] },
  };
});

function match(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) {
      const c = v as { not?: unknown; in?: unknown[] };
      if ("not" in c) return row[k] !== c.not;
      if ("in" in c) return (c.in ?? []).includes(row[k]);
      return true;
    }
    return (row[k] ?? null) === v;
  });
}

vi.mock("@/lib/prisma", () => {
  const table = (rows: Row[]) => ({
    findMany: vi.fn(async ({ where }: { where?: Row } = {}) => rows.filter((r) => match(r, where)).map((r) => ({ ...r }))),
    findUnique: vi.fn(async ({ where }: { where: Row }) => rows.find((r) => match(r, where)) ?? null),
    findFirst: vi.fn(async ({ where }: { where: Row }) => rows.find((r) => match(r, where)) ?? null),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { id: `c_new_${rows.length}`, ...data };
      rows.push(row);
      return row;
    }),
    deleteMany: vi.fn(async ({ where }: { where: Row }) => {
      const keep = rows.filter((r) => !match(r, where));
      const count = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return { count };
    }),
    update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(rows.find((r) => match(r, where))!, data)),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows.filter((r) => match(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
  });
  return {
    prisma: {
      workspaceConnection: table(db.connections),
      workspace: table(db.workspaces),
      workspaceMember: {
        findMany: vi.fn(async ({ where }: { where: Row }) =>
          db.members.filter((m) => m.workspaceId === where.workspaceId && m.role === where.role && !m.archivedAt),
        ),
      },
    },
  };
});
vi.mock("@/server/workspaces/home", () => ({ gitworkWorkspaceId: vi.fn(async () => GITWORK) }));
vi.mock("@/server/email", () => ({ escapeHtml: (s: string) => s, sendWorkspaceEmail: vi.fn() }));

import { storeSecret } from "@/server/stored-secret";
import { encrypt } from "@/lib/encryption";
import { alertBrokenConnections, checkLiveConnections, runConnectionHealth } from "@/server/connections/health-alerts";
import { saveConnection } from "@/server/connections/workspace-connections";

const notify = vi.fn();
const sendEmail = vi.fn(async () => ({ ok: true as const, id: "m1" }));
const github = (status: number) => vi.fn(async () => new Response("{}", { status })) as unknown as typeof fetch;
const slack = (res: { ok?: boolean; error?: string }) => vi.fn(async () => res);

beforeEach(() => {
  db.connections.splice(0);
  db.workspaces.splice(0);
  db.members.splice(0);
  notify.mockClear();
  sendEmail.mockClear();
  db.workspaces.push(
    { id: GITWORK, name: "Gitwork", suspendedAt: null, slackBotTokenEncrypted: encrypt("xoxb-gitwork"), slackBotToken: null },
    { id: ACME, name: "Acme", suspendedAt: null, slackBotTokenEncrypted: encrypt("xoxb-acme"), slackBotToken: null },
  );
  db.members.push(
    { workspaceId: ACME, role: "SUPER_ADMIN", userId: "u_owner", user: { email: "owner@acme.test" }, archivedAt: null },
    { workspaceId: ACME, role: "ADMIN", userId: "u_admin", user: { email: "admin@acme.test" }, archivedAt: null },
    { workspaceId: GITWORK, role: "SUPER_ADMIN", userId: "u_dan", user: { email: "dan@gitwork.test" }, archivedAt: null },
  );
});

const conn = (over: Row): Row => ({
  id: `c_${db.connections.length + 1}`,
  status: "CONNECTED",
  lastError: null,
  alertedAt: null,
  lastCheckedAt: null,
  credentials: null,
  ...over,
});

describe("the daily check", () => {
  it("marks a business's GitHub token GitHub refuses as needing a reconnect", async () => {
    db.connections.push(conn({ workspaceId: ACME, provider: "GITHUB", credentials: storeSecret("ghp_revoked") }));
    const out = await checkLiveConnections({ fetchImpl: github(401) });
    expect(out.broken).toHaveLength(1);
    expect(db.connections[0]).toMatchObject({ status: "NEEDS_RECONNECT" });
  });

  it("leaves a connection alone when the provider only had a bad minute", async () => {
    db.connections.push(
      conn({ workspaceId: ACME, provider: "GITHUB", credentials: storeSecret("ghp_ok") }),
      conn({ workspaceId: ACME, provider: "SLACK" }),
    );
    await checkLiveConnections({ fetchImpl: github(503), slackAuthTest: slack({ ok: false, error: "ratelimited" }) });
    expect(db.connections.map((c) => c.status)).toEqual(["CONNECTED", "CONNECTED"]);
  });

  it("marks a revoked Slack bot token", async () => {
    db.connections.push(conn({ workspaceId: ACME, provider: "SLACK" }));
    await checkLiveConnections({ slackAuthTest: slack({ ok: false, error: "token_revoked" }) });
    expect(db.connections[0].status).toBe("NEEDS_RECONNECT");
  });

  it("never checks Gitwork", async () => {
    db.connections.push(conn({ workspaceId: GITWORK, provider: "SLACK" }));
    const authTest = slack({ ok: false, error: "invalid_auth" });
    await checkLiveConnections({ slackAuthTest: authTest });
    expect(authTest).not.toHaveBeenCalled();
    expect(db.connections[0].status).toBe("CONNECTED");
  });
});

describe("the alert", () => {
  it("tells the business's Super Admins once, in-app and by email, with a Reconnect link", async () => {
    db.connections.push(conn({ workspaceId: ACME, provider: "GITHUB", status: "NEEDS_RECONNECT", lastError: "GitHub refused the token." }));
    await alertBrokenConnections({ notify, sendEmail });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ workspaceId: ACME, userIds: ["u_owner"], title: "GitHub needs reconnecting" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]).toMatchObject([{ to: "owner@acme.test", text: expect.stringContaining("/app/settings/integrations") }]);

    // Still broken the next day: nothing more.
    await alertBrokenConnections({ notify, sendEmail });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("alerts again after it was reconnected and broke again", async () => {
    db.connections.push(conn({ workspaceId: ACME, provider: "SLACK", status: "DISCONNECTED", lastError: "The Foundry app was removed from Slack." }));
    await alertBrokenConnections({ notify, sendEmail });
    expect(db.connections[0].alertedAt).toBeInstanceOf(Date);
    // Reconnected through the ordinary save, which clears alertedAt.
    await saveConnection({ workspaceId: ACME, provider: "SLACK", externalId: "T_ACME" });
    expect(db.connections[0]).toMatchObject({ status: "CONNECTED", alertedAt: null });
    await runConnectionHealth({ notify, sendEmail, slackAuthTest: slack({ ok: false, error: "invalid_auth" }) });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("is sent once even when two runs overlap", async () => {
    db.connections.push(conn({ workspaceId: ACME, provider: "GITHUB", status: "NEEDS_RECONNECT", lastError: "x" }));
    await Promise.all([alertBrokenConnections({ notify, sendEmail }), alertBrokenConnections({ notify, sendEmail })]);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("is never sent for a connection a person disconnected", async () => {
    db.connections.push(conn({ workspaceId: ACME, provider: "GITHUB", status: "DISCONNECTED", lastError: null }));
    await alertBrokenConnections({ notify, sendEmail });
    expect(notify).not.toHaveBeenCalled();
  });

  it("is never sent to Gitwork", async () => {
    db.connections.push(conn({ workspaceId: GITWORK, provider: "SLACK", status: "NEEDS_RECONNECT", lastError: "x" }));
    await alertBrokenConnections({ notify, sendEmail });
    expect(notify).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
