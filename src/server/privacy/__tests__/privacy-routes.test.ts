import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The privacy routes (§425): the queue is platform admins only; a person's own data and requests
 * are never reachable while someone is "viewing as" them; erasing needs the email typed back;
 * the public form's honeypot stores nothing.
 */

const state = vi.hoisted(() => ({
  user: { id: "u1", email: "ada@acme.test", workspaceId: "w-acme", role: "STAFF" } as Record<string, unknown>,
  admin: false,
  created: [] as Array<Record<string, unknown>>,
  erased: [] as string[],
  exported: 0,
  deletionAsked: 0,
}));

class Forbidden extends Error {
  status = 403;
}

vi.mock("@/server/auth/effective-user", () => ({
  requireAuthedUser: vi.fn(async () => state.user),
}));
vi.mock("@/server/platform/admin", () => ({
  requirePlatformAdmin: vi.fn(async () => {
    if (!state.admin) throw new Forbidden("Platform admins only");
    return state.user;
  }),
}));
vi.mock("@/server/privacy/personal-export", () => ({
  buildPersonalExport: vi.fn(async () => {
    state.exported++;
    return { format: "foundry-personal-data-v1" };
  }),
}));
vi.mock("@/server/privacy/erasure", () => ({
  erasePersonForRequest: vi.fn(async (id: string) => {
    state.erased.push(id);
    return { userId: "u9", membershipsRemoved: 1, rowsRemoved: 4 };
  }),
}));
vi.mock("@/server/privacy/requests", () => ({
  createPrivacyRequest: vi.fn(async (input: Record<string, unknown>) => {
    state.created.push(input);
    return { id: "pr1", dueAt: new Date() };
  }),
  auditPrivacy: vi.fn(async () => undefined),
  requestAccountDeletion: vi.fn(async () => {
    state.deletionAsked++;
    return { id: "pr2", dueAt: new Date("2027-01-21T00:00:00Z"), alreadyOpen: false };
  }),
  listOwnPrivacyRequests: vi.fn(async () => []),
  listPrivacyRequests: vi.fn(async () => []),
  logEmailedPrivacyRequest: vi.fn(async () => ({ id: "pr3", dueAt: new Date() })),
  updatePrivacyRequest: vi.fn(async () => undefined),
}));
vi.mock("@/server/rate-limit", () => ({
  assertWithinRateLimit: vi.fn(async () => undefined),
  clientIpFrom: () => "203.0.113.5",
}));
vi.mock("@/server/pulse-lite/turnstile", () => ({ assertValidTurnstileToken: vi.fn(async () => undefined) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => null) },
    privacyRequest: { findUnique: vi.fn(async () => ({ email: "Former@Acme.test" })) },
  },
}));

import { GET as listQueue, POST as logEmailed } from "@/app/api/platform/privacy/route";
import { PATCH as updateOne } from "@/app/api/platform/privacy/[id]/route";
import { POST as erase } from "@/app/api/platform/privacy/[id]/erase/route";
import { GET as exportMine } from "@/app/api/account/privacy/export/route";
import { POST as askDelete } from "@/app/api/account/privacy/requests/route";
import { POST as acceptTerms } from "@/app/api/account/terms/route";
import { POST as publicRequest } from "@/app/api/public/privacy-request/route";

const json = (url: string, method: string, body?: unknown) =>
  new Request(`https://foundry.test${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  state.user = { id: "u1", email: "ada@acme.test", workspaceId: "w-acme", role: "STAFF" };
  state.admin = false;
  state.created = [];
  state.erased = [];
  state.exported = 0;
  state.deletionAsked = 0;
});

describe("the platform queue", () => {
  it("refuses anyone who isn't a platform admin, on every route", async () => {
    expect((await listQueue(json("/api/platform/privacy", "GET"))).status).toBe(403);
    expect((await logEmailed(json("/api/platform/privacy", "POST", { email: "a@b.co", kind: "ACCESS" }))).status).toBe(403);
    expect((await updateOne(json("/api/platform/privacy/pr1", "PATCH", { status: "DONE" }), params("pr1"))).status).toBe(403);
    expect((await erase(json("/api/platform/privacy/pr1/erase", "POST", { confirmEmail: "former@acme.test" }), params("pr1"))).status).toBe(403);
    expect(state.erased).toEqual([]);
  });

  it("lets a platform admin in", async () => {
    state.admin = true;
    expect((await listQueue(json("/api/platform/privacy?status=all", "GET"))).status).toBe(200);
  });

  it("erases only when the request's email is typed back (case-insensitive)", async () => {
    state.admin = true;
    expect((await erase(json("/x", "POST", { confirmEmail: "someone@else.test" }), params("pr1"))).status).toBe(400);
    expect(state.erased).toEqual([]);
    expect((await erase(json("/x", "POST", { confirmEmail: " former@acme.test " }), params("pr1"))).status).toBe(200);
    expect(state.erased).toEqual(["pr1"]);
  });
});

describe("a person's own data", () => {
  it("downloads as a JSON attachment and is recorded as a closed access request", async () => {
    const res = await exportMine(json("/api/account/privacy/export", "GET"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="foundry-my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(state.created[0]).toMatchObject({ kind: "ACCESS", source: "ACCOUNT", status: "DONE", userId: "u1" });
  });

  it("is never handed over, nor deletion asked, nor Terms accepted, while viewing as someone", async () => {
    state.user = { ...state.user, previewedBy: "admin-1" };
    expect((await exportMine(json("/api/account/privacy/export", "GET"))).status).toBe(403);
    expect((await askDelete(json("/api/account/privacy/requests", "POST", { kind: "DELETE" }))).status).toBe(403);
    expect((await acceptTerms(json("/api/account/terms", "POST"))).status).toBe(403);
    expect(state.exported).toBe(0);
    expect(state.deletionAsked).toBe(0);
    expect(state.created).toEqual([]);
  });

  it("asks for deletion as themselves", async () => {
    const res = await askDelete(json("/api/account/privacy/requests", "POST", { kind: "DELETE" }));
    expect(res.status).toBe(201);
    expect(state.deletionAsked).toBe(1);
  });
});

describe("the public form", () => {
  it("stores a valid request, with no account linked when the email has none", async () => {
    const res = await publicRequest(json("/api/public/privacy-request", "POST", { email: "x@y.test", kind: "CORRECT" }) as never);
    expect(res.status).toBe(200);
    expect(state.created).toEqual([expect.objectContaining({ email: "x@y.test", kind: "CORRECT", source: "FORM", userId: null })]);
  });

  it("answers the same to a bot that fills the honeypot, and stores nothing", async () => {
    const real = await (await publicRequest(json("/x", "POST", { email: "x@y.test", kind: "ACCESS" }) as never)).json();
    state.created = [];
    const bot = await publicRequest(json("/x", "POST", { email: "x@y.test", kind: "ACCESS", website: "spam.example" }) as never);
    expect(bot.status).toBe(200);
    expect(await bot.json()).toEqual(real);
    expect(state.created).toEqual([]);
  });
});
