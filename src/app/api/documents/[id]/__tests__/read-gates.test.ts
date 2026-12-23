/**
 * The Docs routes that skipped a gate their siblings apply (§430).
 *
 * Each case drives the REAL route handler with the REAL permission helpers; only the identity
 * resolver, Prisma and the side-effecting modules are faked.
 *
 *   · GET /api/documents/[id] now reads through `loadDocumentForViewer` (doc type + cost blanking)
 *     behind Docs' read permission, as /api/proposals/[id] does.
 *   · pull-support-data needs docs.manage AND Care's manage grant on a Care client of this business.
 *   · ai/apply needs docs.manage and a doc type the caller may open.
 *   · signatures/send-email needs docs.share, as creating the request does.
 *   · activity hides viewer IPs from anyone below Admin, as [id]/analytics hides page detail.
 *   · /api/templates needs Docs' read permission and lists only the caller's doc types.
 *
 * `@/auth` is mocked because next-auth's ESM entrypoints don't resolve in the Node test runner.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EffectiveUser } from "@/server/auth/effective-user";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/bootstrap", () => ({
  ensureBaseRecords: vi.fn(async () => ({ workspace: { id: "ws-1" } })),
}));

const documentFindFirst = vi.fn();
const documentFindUnique = vi.fn();
const templateFindMany = vi.fn();
const templateFindFirst = vi.fn();
const supportClientCount = vi.fn();
const empty = vi.fn(async () => []);

vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: { findFirst: documentFindFirst, findUnique: documentFindUnique },
    documentTemplate: { findMany: templateFindMany, findFirst: templateFindFirst },
    supportClient: { count: supportClientCount },
    documentView: { findMany: vi.fn() },
    signatureEvent: { findMany: empty },
    documentComment: { findMany: empty },
    documentVersion: { findMany: empty },
    documentSection: { findFirst: vi.fn(), update: vi.fn() },
    signatureSigner: { findUnique: vi.fn() },
  },
}));

const pullSupportDataIntoDocument = vi.fn(async () => ({ updated: 3, analyticsFound: false }));
vi.mock("@/server/support-report-doc", () => ({ pullSupportDataIntoDocument }));
vi.mock("@/server/smtp", () => ({ sendSmtpEmail: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn() }));

const getEffectiveUserOrNull = vi.fn();
vi.mock("@/server/auth/effective-user", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/effective-user")>();
  return { ...original, getEffectiveUserOrNull };
});

function member(role: EffectiveUser["role"], permissions: string[] = []): EffectiveUser {
  return {
    id: "user-1",
    email: "person@example.com",
    name: "Person",
    avatarUrl: null,
    role,
    permissions,
    workspaceId: "ws-1",
    membershipId: "mem-1",
  } as EffectiveUser;
}

const ctx = (id = "doc-1") => ({ params: Promise.resolve({ id }) });
const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  supportClientCount.mockResolvedValue(1);
});

describe("GET /api/documents/[id]", () => {
  async function get() {
    const { GET } = await import("@/app/api/documents/[id]/route");
    return GET(new Request("http://localhost/api/documents/doc-1") as never, ctx());
  }

  it("reads an admin doc type as missing for a developer with Docs", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals"]));
    documentFindFirst.mockResolvedValue({ id: "doc-1", documentType: "MSA" });
    expect((await get()).status).toBe(404);
  });
});

describe("POST /api/documents/[id]/pull-support-data", () => {
  async function call() {
    const { POST } = await import("@/app/api/documents/[id]/pull-support-data/route");
    const body = { clientId: "care-1", periodStart: "2026-11-01", periodEnd: "2026-11-30", periodLabel: "November" };
    return POST(post("http://localhost/x", body) as never, ctx());
  }

  it("refuses someone who can't edit documents", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals", "support.manage"]));
    expect((await call()).status).toBe(403);
    expect(pullSupportDataIntoDocument).not.toHaveBeenCalled();
  });

  it("refuses a Docs editor without Care's manage grant", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals", "docs.manage"]));
    documentFindFirst.mockResolvedValue({ id: "doc-1", documentType: "REPORT" });
    expect((await call()).status).toBe(403);
    expect(pullSupportDataIntoDocument).not.toHaveBeenCalled();
  });

  it("refuses another business's Care client", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["docs.manage", "support.manage"]));
    documentFindFirst.mockResolvedValue({ id: "doc-1", documentType: "REPORT" });
    supportClientCount.mockResolvedValue(0);
    expect((await call()).status).toBe(404);
    expect(pullSupportDataIntoDocument).not.toHaveBeenCalled();
  });

  it("lets a Docs editor with Care's manage grant through", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["docs.manage", "support.manage"]));
    documentFindFirst.mockResolvedValue({ id: "doc-1", documentType: "REPORT" });
    expect((await call()).status).toBe(200);
    expect(pullSupportDataIntoDocument).toHaveBeenCalledOnce();
  });
});

describe("POST /api/documents/[id]/ai/apply", () => {
  it("refuses someone who can't edit documents", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals"]));
    const { POST } = await import("@/app/api/documents/[id]/ai/apply/route");
    const res = await POST(post("http://localhost/x", { sectionKey: "intro", after: {} }) as never, ctx());
    expect(res.status).toBe(403);
  });

  it("reads an admin doc type as missing for a developer editor", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["docs.manage"]));
    documentFindFirst.mockResolvedValue({ id: "doc-1", documentType: "NDA" });
    const { POST } = await import("@/app/api/documents/[id]/ai/apply/route");
    const res = await POST(post("http://localhost/x", { sectionKey: "intro", after: {} }) as never, ctx());
    expect(res.status).toBe(404);
  });
});

describe("POST /api/documents/[id]/signatures/send-email", () => {
  it("refuses someone who can't send documents out", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals", "docs.manage"]));
    const { POST } = await import("@/app/api/documents/[id]/signatures/send-email/route");
    const res = await POST(post("http://localhost/x", { signerId: "s-1" }), ctx());
    expect(res.status).toBe(403);
    expect(documentFindFirst).not.toHaveBeenCalled();
  });
});

describe("GET /api/documents/[id]/activity", () => {
  async function get() {
    documentFindFirst.mockResolvedValue({ id: "doc-1", documentType: "REPORT" });
    documentFindUnique.mockResolvedValue({ id: "doc-1", createdAt: new Date() });
    const { prisma } = await import("@/lib/prisma");
    (prisma.documentView.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: "v1", createdAt: new Date(), ip: "203.0.113.9", origin: "PUBLIC", signer: null },
    ]);
    const { GET } = await import("@/app/api/documents/[id]/activity/route");
    const res = await GET(new Request("http://localhost/x") as never, ctx());
    return (await res.json()) as { data?: { activity: Array<{ ip?: string | null }> }; activity?: Array<{ ip?: string | null }> };
  }
  const ips = (json: Awaited<ReturnType<typeof get>>) => (json.data ?? json).activity!.map((a) => a.ip);

  it("hides viewer IPs from a developer", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals"]));
    expect(ips(await get())).toEqual([null]);
  });

  it("shows them to an Admin", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("ADMIN"));
    expect(ips(await get())).toEqual(["203.0.113.9"]);
  });
});

describe("GET /api/templates", () => {
  async function list() {
    templateFindMany.mockResolvedValue([]);
    const { GET } = await import("@/app/api/templates/route");
    const req = Object.assign(new Request("http://localhost/api/templates"), {
      nextUrl: new URL("http://localhost/api/templates"),
    });
    return GET(req as never);
  }

  it("refuses someone without Docs", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER"));
    expect((await list()).status).toBe(403);
    expect(templateFindMany).not.toHaveBeenCalled();
  });

  it("lists only the developer's own doc types", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals"]));
    expect((await list()).status).toBe(200);
    const where = templateFindMany.mock.calls[0][0].where as { AND: Array<Record<string, unknown>> };
    const types = (where.AND[1].documentType as { in: string[] }).in;
    expect(types).toContain("REPORT");
    expect(types).not.toContain("MSA");
  });

  it("refuses a single admin-type template for a developer", async () => {
    getEffectiveUserOrNull.mockResolvedValue(member("DEVELOPER", ["proposals"]));
    templateFindFirst.mockResolvedValue({ id: "t-1", documentType: "NDA" });
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(new Request("http://localhost/x") as never, { params: Promise.resolve({ id: "t-1" }) });
    expect(res.status).toBe(404);
  });
});
