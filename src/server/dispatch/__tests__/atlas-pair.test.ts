import { randomBytes } from "node:crypto";
import { vi, beforeEach, afterEach, expect, it } from "vitest";
import { POST as device } from "@/app/api/mcp/work/route";
import { POST as web } from "@/app/api/v1/atlas/pair/route";
import { pairedConfig, nativeConfig } from "../atlas-pair";
import { digest } from "@/server/dispatch/local-pilot";

const m = vi.hoisted(() => ({
  admin: vi.fn(),
  grant: vi.fn(),
  auth: vi.fn(),
  actor: vi.fn(),
  workspace: vi.fn(),
  link: vi.fn(),
  privilege: vi.fn(),
  audit: vi.fn(),
  rate: vi.fn(),
  find: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  clear: vi.fn(),
  process: vi.fn(),
  tickets: { findFirst: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: m.workspace },
    mcpConnection: { findUnique: m.link },
    agentConfig: { findUnique: m.find, create: m.save, deleteMany: m.remove },
    oAuthConnectState: m.tickets,
    dispatchPilotSlot: { deleteMany: m.clear },
  },
}));
vi.mock("@/auth", () => ({ auth: m.auth }));
vi.mock("@/auth.config", () => ({ SESSION_VERSION: 5 }));
vi.mock("@/server/connections/oauth-state", () => ({ appBase: () => "https://example.invalid" }));
vi.mock("@/lib/workspace-identity", () => ({ isGitworkSlug: (s: string) => s === "workspace" }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: m.audit }));
vi.mock("@/server/rate-limit", () => ({ assertWithinRateLimit: m.rate }));
vi.mock("@/server/platform/admin", () => ({
  isPlatformAdminUserId: m.privilege,
  requirePlatformAdmin: m.admin,
}));
vi.mock("@/server/oauth", () => ({ validateAccessToken: m.grant }));
vi.mock("@/server/mcp/auth", () => ({ resolveMcpActor: m.actor }));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({}));
vi.mock("@/server/dispatch/assistant/scope", () => ({}));
vi.mock("@/server/knowledge/ask", () => ({}));
vi.mock("../atlas", () => ({ worker: m.process, body: async (req: Request) => req.json() }));

const user = {
  id: "operator",
  workspaceId: "example",
  role: "SUPER_ADMIN",
  membershipId: "membership",
};
const link = {
  id: "connection",
  workspaceId: user.workspaceId,
  revokedAt: null,
  client: { clientName: "Memory Mac Work", redirectUris: ["http://127.0.0.1:50001/foundry"] },
};
const token = randomBytes(32).toString("hex"),
  worker = digest(token),
  subject = digest(JSON.stringify(["atlas-v1", digest(user.workspaceId), user.id]));
const fingerprint = digest("work-device-v1:" + worker).slice(0, 12);
const approval = { action: "confirm", fingerprint };
const request = { action: "request", worker, subject };
const origin = "https://example.invalid";
const post = (data: unknown, headers: Record<string, string>) =>
  new Request(origin, {
    method: "POST",
    body: JSON.stringify(data),
    headers: { "content-type": "application/json", ...headers },
  });
const browser = (data: unknown, extra = {}) =>
  web(post(data, { origin, "sec-fetch-site": "same-origin", ...extra }));
const machine = (data: unknown, extra = {}) =>
  device(post(data, { authorization: "Bearer example", ...extra }));
const claim = (proof = token) => machine({ action: "claim" }, { "x-work-device": proof });

beforeEach(() => {
  vi.resetAllMocks();
  for (const k of [
    "ATLAS_ENABLED",
    "ATLAS_OWNER",
    "ATLAS_WORKSPACE",
    "ATLAS_ORIGIN",
    "ATLAS_WORKER_SHA256",
  ])
    vi.stubEnv(k, undefined);
  vi.stubEnv("ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  m.auth.mockResolvedValue({ user: { ...user, sessionVersion: 5 } });
  for (const mock of [m.actor, m.admin]) mock.mockResolvedValue(user);
  m.workspace.mockResolvedValue({ id: user.workspaceId, slug: "workspace", mcpEnabled: true });
  m.privilege.mockResolvedValue(true);
  m.grant.mockResolvedValue({ user, scope: ["mcp"], oauthClientId: "registration" });
  m.link.mockResolvedValue(link);
  let ticket: Record<string, unknown> | null = null;
  let row: Record<string, unknown> | null = null;
  m.find.mockImplementation(async () => row);
  m.save.mockImplementation(async ({ data }) => {
    if (row) throw Error();
    row = { ...data, id: "one", updatedAt: new Date() };
  });
  m.remove.mockImplementation(async () => {
    row = null;
    return { count: 1 };
  });
  m.tickets.upsert.mockImplementation(async ({ create }) => {
    ticket ??= create;
    return ticket;
  });
  m.tickets.findFirst.mockImplementation(async () => ticket);
  m.tickets.deleteMany.mockImplementation(async ({ where }) => {
    if (!where.expiresAt?.lte && ticket) {
      ticket = null;
      return { count: 1 };
    }
    return { count: 0 };
  });
  m.process.mockImplementation(async (req: Request) =>
    Response.json({ action: (await req.json()).action }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("requires separate web confirmation and protects the machine key from both responses and storage", async () => {
  expect((await claim()).status).toBe(403);
  expect(await (await machine(request)).json()).toEqual({ state: "pending", fingerprint });
  expect(m.tickets.upsert.mock.calls[0][0].create.payload).not.toContain(worker);
  expect((await claim()).status).toBe(403);
  expect((await browser({ ...approval, fingerprint: "wrong" })).status).toBe(403);
  expect(await (await browser({ action: "status" })).json()).toEqual({
    state: "pending",
    fingerprint,
  });
  expect(await (await browser(approval)).json()).toEqual({ state: "linked", fingerprint });
  expect(m.save.mock.calls[0][0].data.configJson).not.toContain(worker);
  expect((await pairedConfig(user.workspaceId)).subject).toBe(subject);
  expect(await (await claim()).json()).toEqual({ action: "claim" });
  expect((await claim(randomBytes(32).toString("hex"))).status).toBe(403);
  expect((await machine({ ...request, worker: randomBytes(32).toString("hex") })).status).toBe(403);
  expect((await browser(approval)).status).toBe(403);
  expect(await (await browser({ action: "disconnect", fingerprint })).json()).toEqual({
    state: "idle",
  });
  expect(m.clear).toHaveBeenCalledWith({ where: { workspaceId: user.workspaceId, worker } });
  expect((await claim()).status).toBe(403);
  expect(m.process).toHaveBeenCalledTimes(1);
  expect(m.audit).toHaveBeenCalledTimes(2);
});
it("refuses browser requests on the device route and bearer, preview or cross-site approval", async () => {
  for (const h of [{ cookie: "browser" }, { origin }, { "x-view-as-user": "example" }])
    expect((await machine(request, h)).status).toBe(403);
  expect((await machine(request)).status).toBe(200);
  for (const h of [
    { authorization: "Bearer other" },
    { origin: "https://other.invalid" },
    { "sec-fetch-site": "cross-site" },
    { "x-view-as-user": "guest" },
  ]) {
    expect((await browser(approval, h)).status).toBe(403);
  }
  m.auth.mockResolvedValue({ user: { ...user, id: "another", sessionVersion: 5 } });
  expect((await browser(approval)).status).toBe(403);
  expect(m.save).not.toHaveBeenCalled();
});
it("refuses a different admin, lost membership, impersonation, or inactive registration", async () => {
  await machine(request);
  await browser(approval);
  for (const u of [
    null,
    { ...user, role: "STAFF" },
    { ...user, membershipId: "replacement" },
    { ...user, previewedBy: "someone" },
    { ...user, supportGrantId: "grant" },
  ]) {
    m.actor.mockResolvedValue(u);
    expect((await claim()).status).toBe(403);
    await expect(pairedConfig(user.workspaceId)).rejects.toThrow();
  }
  m.actor.mockResolvedValue(user);
  for (const c of [
    null,
    { ...link, id: "replacement" },
    { ...link, workspaceId: "another" },
    { ...link, revokedAt: new Date() },
    { ...link, client: { ...link.client, redirectUris: ["https://other.invalid"] } },
  ]) {
    m.link.mockResolvedValue(c);
    expect((await claim()).status).toBe(403);
    await expect(pairedConfig(user.workspaceId)).rejects.toThrow();
  }
  expect(m.process).not.toHaveBeenCalled();
});
it("honours explicit deployment switches, tenant isolation and MCP revocation", async () => {
  await machine(request);
  await browser(approval);
  await expect(pairedConfig("another")).rejects.toThrow();
  m.workspace.mockResolvedValueOnce({ id: user.workspaceId, slug: "workspace", mcpEnabled: false });
  expect((await claim()).status).toBe(403);
  m.privilege.mockResolvedValueOnce(false);
  expect((await claim()).status).toBe(403);
  m.grant.mockResolvedValueOnce({ user, scope: ["os"], oauthClientId: "registration" });
  expect((await claim()).status).toBe(403);
  m.grant.mockResolvedValueOnce({ user, scope: ["mcp"], oauthClientId: "other" });
  expect((await claim()).status).toBe(403);
  m.grant.mockResolvedValueOnce(null);
  expect((await claim()).status).toBe(403);
  vi.stubEnv("ATLAS_ENABLED", "0");
  expect((await claim()).status).toBe(403);
  await expect(pairedConfig(user.workspaceId)).rejects.toThrow();
  expect(m.process).not.toHaveBeenCalled();
});
it("fails if the code expires before confirmation or a concurrent request consumes it", async () => {
  await machine(request);
  m.tickets.deleteMany.mockResolvedValueOnce({ count: 0 });
  expect((await browser(approval)).status).toBe(403);
  expect(m.tickets.deleteMany).toHaveBeenLastCalledWith({
    where: expect.objectContaining({ stateHash: worker, expiresAt: { gt: expect.any(Date) } }),
  });
  expect(m.save).not.toHaveBeenCalled();
});

it("keeps native totals in the home workspace only and honours the deployment switch", async () => {
  m.workspace.mockResolvedValue({
    id: "example",
    slug: "workspace",
    modulesRestricted: false,
    enabledModules: [],
    disabledModules: [],
    mcpEnabled: false,
  });
  expect(await nativeConfig("example")).toMatchObject({ workspaceId: "example", worker: "" });
  await expect(nativeConfig("other")).rejects.toThrow();
  vi.stubEnv("ATLAS_ENABLED", "0");
  await expect(nativeConfig("example")).rejects.toThrow();
});

it("looks up the exact signed-in workspace and refuses another business at that same id", async () => {
  m.workspace.mockResolvedValue({
    id: user.workspaceId,
    slug: "other",
    modulesRestricted: false,
    enabledModules: [],
    disabledModules: [],
    mcpEnabled: true,
  });
  await expect(nativeConfig(user.workspaceId)).rejects.toThrow();
  expect(m.workspace).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: user.workspaceId } }),
  );
  expect((await machine(request)).status).toBe(403);
  expect((await browser({ action: "status" })).status).toBe(403);
  expect(m.save).not.toHaveBeenCalled();
  expect(m.tickets.upsert).not.toHaveBeenCalled();
});
