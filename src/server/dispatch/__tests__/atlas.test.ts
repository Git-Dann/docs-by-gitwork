import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { POST as app } from "@/app/api/v1/atlas/route";
import { POST as worker } from "@/app/api/dispatch/atlas/worker/route";
import { digest } from "@/server/dispatch/local-pilot";
import { year } from "../atlas-contract";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  member: vi.fn(),
  caller: vi.fn(),
  open: vi.fn(),
  search: vi.fn(),
  project: vi.fn(),
  mobile: vi.fn(),
  current: vi.fn(),
  check: vi.fn(),
  slots: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  workspace: vi.fn(),
  folder: vi.fn(),
  directory: vi.fn(),
  flow: vi.fn(),
  markers: vi.fn(),
  chunks: vi.fn(),
  gate: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: mocks.session }));
vi.mock("@/auth.config", () => ({ SESSION_VERSION: 11 }));
vi.mock("@/server/auth/mobile-jwt", () => ({ verifyMobileToken: mocks.mobile }));
vi.mock("@/server/auth/effective-user", () => ({
  requireAuthedUser: mocks.caller,
  assertInternal: vi.fn(),
}));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({
  assertAssistantAvailable: mocks.gate,
}));
vi.mock("@/server/mcp/auth", () => ({ resolveEffectiveUserById: mocks.member }));
vi.mock("@/server/dispatch/assistant/scope", () => ({ openScope: mocks.open }));
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge: mocks.search }));
vi.mock("@/server/system-markers", () => ({
  markSystem: vi.fn(),
  readSystemMarkers: mocks.markers,
}));
vi.mock("@/server/rate-limit", () => ({
  assertWithinRateLimit: vi.fn(),
  RateLimitedError: class extends Error {},
}));
vi.mock("../atlas-pair", () => ({ pairedMode: () => false }));
vi.mock("../atlas-work", () => ({
  directory: mocks.directory,
  folder: mocks.folder,
  workFlow: mocks.flow,
}));
vi.mock("../atlas-sources", () => ({ columns: { id: true }, project: mocks.project }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    dispatchPilotSlot: mocks.slots,
    workspace: { findUnique: mocks.workspace },
    workspaceClient: { findFirst: mocks.current },
    knowledgeChunk: { findMany: mocks.chunks },
  },
}));

const origin = "https://foundry.invalid";
const user = {
  id: "reader",
  role: "STAFF",
  workspaceId: "sample",
  membershipId: "active",
  permissions: ["dispatch.use", "clients"],
};
const browser = { origin, "sec-fetch-site": "same-origin" };
const key = randomBytes(32).toString("hex");
const mobile = {
  authorization: "Bearer test-session",
  "x-foundry-user-id": "reader",
  "x-foundry-user-role": "STAFF",
  "x-foundry-user-email": "sample@example.invalid",
  "x-foundry-user-workspace": "sample",
};
const ask = { action: "ask", client: "sample", question: "What is needed for the release?" };
const text = "A retest is required before launch.";
const date = "2026-01-10";
const evidence = {
  id: randomUUID(),
  kind: "page",
  date,
  title: "Release",
  body: text,
  revision: "one",
};
const make = (b: unknown, h: Record<string, string>) =>
  new Request(origin, {
    method: "POST",
    headers: { "content-type": "application/json", ...h },
    body: JSON.stringify(b),
  });
const send = (b: unknown, h: Record<string, string> = browser) => app(make(b, h));
const relay = (b: unknown) => worker(make(b, { authorization: "Bearer " + key }));
type Job = {
  id: string;
  phase: string;
  userId: string;
  sealed: string;
  expiresAt: Date;
  worker: string;
  workspaceId: string;
};
let slot: Job | null = null;
function matches(w: Record<string, unknown>) {
  return (
    !!slot &&
    Object.entries(w).every(([k, v]) => {
      if (k === "expiresAt") {
        const expiry = v as { gt?: Date; lte?: Date };
        return expiry.gt ? slot!.expiresAt > expiry.gt : slot!.expiresAt <= expiry.lte!;
      }
      return slot![k as keyof Job] === v;
    })
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  slot = null;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T10:00:00Z"));
  for (const [k, v] of Object.entries({
    ATLAS_ENABLED: "1",
    ATLAS_OWNER: "owner",
    ATLAS_WORKSPACE: "sample",
    ATLAS_ORIGIN: origin,
    ATLAS_WORKER_SHA256: digest(key),
    ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    ATLAS_MIRROR: "0",
  }))
    vi.stubEnv(k, v);
  mocks.workspace.mockResolvedValue({
    modulesRestricted: false,
    enabledModules: [],
    dispatchConfig: {},
  });
  mocks.flow.mockImplementation(async () => {
    const y = sampleYear();
    return { ...y, partial: 0, months: y.months.map((m) => ({ ...m, mail: null, created: 9 })) };
  });
  mocks.session.mockResolvedValue({ user: { ...user, sessionVersion: 11 } });
  mocks.member.mockResolvedValue(user);
  mocks.caller.mockResolvedValue(user);
  mocks.open.mockResolvedValue({ user, client: { id: "client", slug: "sample", name: "Sample" } });
  mocks.current.mockResolvedValue({ id: "client" });
  mocks.mobile.mockResolvedValue({ sub: user.id, workspaceId: user.workspaceId });
  mocks.markers.mockImplementation(async ([k]: string[]) => ({ [k]: new Date() }));
  mocks.search.mockResolvedValue({
    hits: [{ clientId: "client", sourceId: "source", sourceType: "page", snippet: text, date }],
  });
  mocks.chunks.mockResolvedValue([{ id: evidence.id, text }]);
  mocks.project.mockResolvedValue([evidence]);
  mocks.slots.findFirst.mockImplementation(async ({ where }) =>
    matches(where) ? { ...slot } : null,
  );
  mocks.slots.create.mockImplementation(async ({ data }) => {
    if (slot) throw Object.assign(Error(), { code: "P2002" });
    slot = data;
    return data;
  });
  mocks.slots.deleteMany.mockImplementation(async ({ where }) => {
    const count = Number(matches(where));
    if (count) slot = null;
    return { count };
  });
  mocks.slots.updateMany.mockImplementation(async ({ where, data }) => {
    const count = Number(matches(where));
    if (count && slot) Object.assign(slot, data);
    return { count };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function sampleYear() {
  return {
    version: 1,
    timeZone: "Europe/London",
    first: "2026-01-01",
    through: "2026-12-31",
    checked: Date.now(),
    boards: 4,
    partial: 1,
    missing: 0,
    months: Array.from({ length: 12 }, (_, i) => ({
      start: new Date(Date.UTC(2026, i, 1)).toISOString().slice(0, 10),
      until: new Date(Date.UTC(2026, i + 1, 1)).toISOString().slice(0, 10),
      created: 4,
      done: 2,
      clients: 2,
      mail: i === 9 ? null : 6,
    })),
  };
}

it("runs a web question through the queue, rechecks evidence and consumes the result once", async () => {
  const res = await send(ask);
  expect(res.status).toBe(202);
  const { id } = await res.json();
  expect(slot?.sealed).not.toContain(ask.question);
  const claim = await (await relay({ action: "claim" })).json();
  expect(claim.job).toEqual({
    id,
    action: "ask",
    question: ask.question,
    passages: [{ type: "page", text, date }],
  });
  expect((await relay({ action: "finish", id, result: [1] })).status).toBe(200);
  const result = await send({ action: "result", id });
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.json()).toEqual({
    state: "ready",
    sources: [{ type: "page", text, date, title: "Release" }],
  });
  expect((await send({ action: "result", id })).status).toBe(403);
  expect(mocks.project).toHaveBeenCalledTimes(4);
});
it("allows staff to read the same aggregate year over mobile with mail counts only", async () => {
  const { id } = await (await send({ action: "year" }, mobile)).json();
  const job = await (await relay({ action: "claim" })).json();
  expect(job).toEqual({ job: { id, action: "year" } });
  const result = sampleYear();
  expect((await relay({ action: "finish", id, result })).status).toBe(200);
  expect(await (await send({ action: "result", id }, mobile)).json()).toEqual({
    state: "ready",
    origin: "foundry",
    year: { ...result, partial: 0, months: result.months.map((m) => ({ ...m, created: 9 })) },
  });
  expect((await send({ action: "figures", period: "today", daily: true }, mobile)).status).toBe(
    403,
  );
});
it("rejects extra text fields, corrupt totals and incomplete year spans", () => {
  const report = sampleYear();
  expect(year(report)).toEqual(report);
  expect(() => year({ ...report, sender: "sample" })).toThrow();
  expect(() => year({ ...report, months: report.months.slice(1) })).toThrow();
  expect(() => year({ ...report, through: "2025-12-31" })).toThrow();
  expect(() =>
    year({ ...report, months: report.months.map((m) => ({ ...m, mail: "message" })) }),
  ).toThrow();
});
it("does not accept a client override, a worker key, preview identity or a cross-origin session", async () => {
  expect((await send({ ...ask, userId: "owner" })).status).toBe(403);
  expect((await send(ask, { authorization: "Bearer " + key })).status).toBe(403);
  expect((await send(ask, { ...browser, "x-view-as-user": "someone" })).status).toBe(403);
  expect((await send(ask, { ...browser, origin: "https://other.invalid" })).status).toBe(403);
  expect((await send(ask, { ...mobile, cookie: "session=example" })).status).toBe(403);
  expect((await send(ask, { ...mobile, "x-foundry-user-id": "other" })).status).toBe(403);
  expect((await send(ask, { ...mobile, "x-foundry-user-workspace": "other" })).status).toBe(403);
  expect(mocks.search).not.toHaveBeenCalled();
});
it("rejects disabled accounts, other workspaces, guests and workspace previews", async () => {
  for (const u of [
    null,
    { ...user, role: "GUEST" },
    { ...user, workspaceId: "other" },
    { ...user, previewedBy: "someone" },
    { ...user, supportGrantId: "grant" },
  ]) {
    mocks.member.mockResolvedValue(u);
    expect((await send({ action: "year" })).status).toBe(403);
  }
});
it("keeps totals available without granting any client or assistant access", async () => {
  mocks.member.mockResolvedValue({ ...user, role: "DEVELOPER", permissions: [] });
  mocks.gate.mockRejectedValue(Error());
  const d = await (await send({ action: "directory" })).json();
  expect(d).toMatchObject({ state: "directory", clients: [], sources: [], business: true });
  expect((await send({ action: "access", client: "sample" })).status).toBe(403);
  expect((await send({ action: "folder", client: "sample", folder: "" })).status).toBe(403);
  expect((await send(ask)).status).toBe(403);
  expect((await send({ action: "year" })).status).toBe(202);
  expect(mocks.search).not.toHaveBeenCalled();
  expect(mocks.directory).not.toHaveBeenCalled();
});
it("excludes a different client and suppresses team-only pages", async () => {
  const item = { sourceId: "source", sourceType: "page", snippet: text };
  mocks.search.mockResolvedValue({
    hits: [
      { ...item, clientId: "other" },
      { ...item, clientId: "client", teamOnly: true },
    ],
  });
  expect(await (await send(ask)).json()).toEqual({ state: "ready", sources: [] });
  expect(slot).toBeNull();
  mocks.open.mockRejectedValue(Error());
  expect((await send({ action: "folder", client: "other", folder: "" })).status).toBe(403);
  expect(mocks.folder).not.toHaveBeenCalled();
});
it("removes expired jobs and declines another user's result", async () => {
  const { id } = await (await send(ask)).json();
  mocks.slots.findFirst.mockResolvedValueOnce({ ...slot, userId: "another" });
  expect((await send({ action: "result", id })).status).toBe(403);
  vi.advanceTimersByTime(106000);
  expect(await (await relay({ action: "claim" })).json()).toEqual({ job: null });
  expect(slot).toBeNull();
});
it("revocation or a source edit between finish and display blocks delivery", async () => {
  for (const revoked of [true, false]) {
    mocks.open.mockResolvedValue({ client: { id: "client", slug: "sample", name: "Sample" } });
    const { id } = await (await send(ask)).json();
    await relay({ action: "claim" });
    expect((await relay({ action: "finish", id, result: [1] })).status).toBe(200);
    if (revoked) mocks.open.mockRejectedValue(Error());
    else mocks.project.mockResolvedValue([{ ...evidence, revision: "new" }]);
    expect((await send({ action: "result", id })).status).toBe(403);
    expect(slot).toBeNull();
  }
});
it("refuses duplicate and cancelled work and distinguishes offline from no matches", async () => {
  const { id } = await (await send(ask)).json();
  expect((await send(ask)).status).toBe(409);
  expect((await send({ action: "cancel", id })).status).toBe(200);
  expect(slot).toBeNull();
  mocks.markers.mockResolvedValue({});
  expect((await send(ask)).status).toBe(503);
  expect(slot).toBeNull();
});
it("cannot read a mirror without its independent opt-in or leak cleartext in errors", async () => {
  const response = await relay({ action: "manifest" });
  expect(response.status).toBe(403);
  expect(JSON.stringify(await response.json())).not.toContain("owner");
  expect((await worker(make({ action: "claim" }, browser))).status).toBe(403);
  vi.stubEnv("ATLAS_ENABLED", "0");
  expect((await send(ask)).status).toBe(403);
});

it("quietly hides optional HQ navigation without returning data when unconfigured or denied", async () => {
  vi.stubEnv("ATLAS_ENABLED", "0");
  for (const client of ["_company", "example"]) {
    const r = await send({ action: "probe", client });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ state: "unavailable" });
  }
  expect((await send({ action: "directory" })).status).toBe(403);
  vi.stubEnv("ATLAS_ENABLED", "1");
  mocks.member.mockResolvedValue(null);
  expect(await (await send({ action: "probe", client: "_company" })).json()).toEqual({
    state: "unavailable",
  });
  expect((await send({ action: "year" })).status).toBe(403);
  expect(mocks.search).not.toHaveBeenCalled();
  expect(mocks.directory).not.toHaveBeenCalled();
});

it("withholds all mailbox counts when Gmail was switched off mid-request", async () => {
  const { id } = await (await send({ action: "year" })).json();
  await relay({ action: "claim" });
  expect((await relay({ action: "finish", id, result: sampleYear() })).status).toBe(200);
  mocks.workspace.mockResolvedValue({ dispatchConfig: { disabledSources: ["gmail"] } });
  const reply = await (await send({ action: "result", id })).json();
  expect(reply.year.months.map((m: { mail: null }) => m.mail)).toEqual(Array(12).fill(null));
});

it("keeps recorded flow available without a relay and never invents mail counts", async () => {
  mocks.markers.mockResolvedValue({});
  const r = await (await send({ action: "year" })).json();
  expect(r.year.months[0]).toMatchObject({ mail: null, created: 9, done: 2 });
  expect(mocks.flow).toHaveBeenCalledWith("sample");
  expect(mocks.slots.create).not.toHaveBeenCalled();
  expect((await send({ action: "flow", workspaceId: "other" })).status).toBe(403);
  mocks.member.mockResolvedValueOnce(user).mockResolvedValueOnce(null);
  expect((await send({ action: "flow" })).status).toBe(403);
});
