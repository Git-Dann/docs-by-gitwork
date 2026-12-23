/**
 * Public endpoints that could be hammered or replayed (§430): the Care inbound webhook, a shared
 * document's view/comment/accept routes, Pulse monitor webhook secrets, and the timeline and
 * brand shares of an archived client or a suspended business.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  clientFind: vi.fn(),
  dsFind: vi.fn(),
  viewFind: vi.fn(),
  viewCreate: vi.fn(),
  docUpdateMany: vi.fn(),
  sectionCount: vi.fn(),
  commentCount: vi.fn(),
  commentCreate: vi.fn(async ({ data }: { data: unknown }) => data),
  refusal: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: { findFirst: h.clientFind },
    clientDesignSystem: { findFirst: h.dsFind },
    documentView: { findFirst: h.viewFind, create: h.viewCreate },
    document: { updateMany: h.docUpdateMany },
    documentSection: { count: h.sectionCount },
    documentComment: { count: h.commentCount, create: h.commentCreate },
  },
}));
vi.mock("@/server/workspaces/gate", () => ({ workspaceRefusal: h.refusal, ACTIVE_WORKSPACE: { suspendedAt: null } }));
vi.mock("@/server/tasks", () => ({ assertClientInScope: async () => undefined }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));

import { isPlausibleWebhookToken, webhookPayloadSchema, webhookTokenMatches } from "@/server/support-webhook";
import { recordDocumentView } from "@/server/document-analytics";
import { createPublicComment } from "@/server/document-comments";
import { newMonitorWebhookSecret, verifyGithubSignature } from "@/server/pulse-agents/monitor";
import { getPublicTimeline } from "@/server/client-timeline";
import { getPublicDesignSystem } from "@/server/design-system";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

beforeEach(() => vi.clearAllMocks());

describe("the Care inbound webhook", () => {
  it("refuses a token that can't be one before any lookup", () => {
    expect(isPlausibleWebhookToken(crypto.randomUUID())).toBe(true);
    expect(isPlausibleWebhookToken("x")).toBe(false);
    expect(isPlausibleWebhookToken("a".repeat(129))).toBe(false);
    expect(isPlausibleWebhookToken("abc def ghi jkl mno")).toBe(false);
    const src = read("src/app/api/support/webhook/[token]/route.ts");
    const firstQuery = src.indexOf("prisma.accountConnection");
    expect(src.indexOf("isPlausibleWebhookToken(token)")).toBeLessThan(firstQuery);
    expect(src.indexOf("assertWithinRateLimit(")).toBeLessThan(firstQuery);
    expect(src).not.toMatch(/webhookToken === token/);
  });

  it("compares tokens in constant time, and only equal strings match", () => {
    expect(webhookTokenMatches("abcdefabcdefabcdef", "abcdefabcdefabcdef")).toBe(true);
    expect(webhookTokenMatches("abcdefabcdefabcdef", "abcdefabcdefabcdeX")).toBe(false);
    expect(webhookTokenMatches("short", "abcdefabcdefabcdef")).toBe(false);
    expect(webhookTokenMatches(undefined, "abcdefabcdefabcdef")).toBe(false);
  });

  it("caps the payload", () => {
    expect(webhookPayloadSchema.safeParse({ body: "hi", tags: ["a", "b"] }).success).toBe(true);
    expect(webhookPayloadSchema.safeParse({ body: "hi", tags: Array(21).fill("t") }).success).toBe(false);
    expect(webhookPayloadSchema.safeParse({ body: "hi", tags: ["x".repeat(41)] }).success).toBe(false);
    expect(webhookPayloadSchema.safeParse({ body: "hi", tags: [1] }).success).toBe(false);
    expect(webhookPayloadSchema.safeParse({ body: "hi", subject: "s".repeat(501) }).success).toBe(false);
    expect(webhookPayloadSchema.safeParse({ body: "b".repeat(50_001) }).success).toBe(false);
  });
});

describe("a shared document's public routes", () => {
  const view = { documentId: "d1", ip: null, userAgent: null, referer: null, country: null, city: null, device: "desktop", browser: null, os: null };

  it("a reload by the same visitor is not a new visit; a new visitor is", async () => {
    h.docUpdateMany.mockResolvedValue({ count: 0 });
    h.viewCreate.mockResolvedValue({ id: "v2" });
    h.viewFind.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "v1" });
    expect((await recordDocumentView({ ...view, sessionId: "s2", visitorId: "vis" })).isNewVisit).toBe(false);
    h.viewFind.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect((await recordDocumentView({ ...view, sessionId: "s3", visitorId: "other" })).isNewVisit).toBe(true);
    h.viewFind.mockResolvedValueOnce({ id: "v1" });
    expect((await recordDocumentView({ ...view, sessionId: "s1", visitorId: "vis" })).isNewVisit).toBe(false);
  });

  it("the view route is rate limited and posts DOC_VIEWED once per visit", () => {
    const src = read("src/app/api/docs/[token]/view/route.ts");
    expect(src.indexOf("assertWithinRateLimit(")).toBeLessThan(src.indexOf("prisma.document.findFirst"));
    expect(src).toMatch(/if \(isNewVisit\) \{\s*void notifyDocumentEvent\(\{[\s\S]*?kind: "DOC_VIEWED"/);
  });

  it("a public comment can't name another document's section", async () => {
    h.sectionCount.mockResolvedValue(0);
    await expect(
      createPublicComment({ documentId: "d1", sectionId: "other-doc-section", parentId: null, authorName: "A", authorEmail: "a@x.com", body: "Hi" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(h.sectionCount).toHaveBeenCalledWith({ where: { id: "other-doc-section", documentId: "d1" } });
    expect(h.commentCreate).not.toHaveBeenCalled();
  });

  it("comments and accept are rate limited; the same decision twice changes nothing", () => {
    expect(read("src/app/api/docs/[token]/comments/route.ts")).toMatch(/assertWithinRateLimit\(/);
    const accept = read("src/app/api/docs/[token]/accept/route.ts");
    expect(accept).toMatch(/assertWithinRateLimit\(/);
    const unchanged = accept.indexOf("unchanged: true");
    expect(unchanged).toBeGreaterThan(0);
    expect(unchanged).toBeLessThan(accept.indexOf("prisma.document.update("));
  });
});

describe("Pulse monitor webhook secrets", () => {
  it("are 32 random bytes, set on create", () => {
    const a = newMonitorWebhookSecret();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newMonitorWebhookSecret()).not.toBe(a);
    expect(read("src/server/pulse-agents/monitor.ts")).toMatch(/webhookSecret: newMonitorWebhookSecret\(\)/);
  });

  it("an empty secret verifies nothing", async () => {
    const { createHmac } = await import("node:crypto");
    const sig = `sha256=${createHmac("sha256", "").update("{}").digest("hex")}`;
    expect(verifyGithubSignature("{}", "", sig)).toBe(false);
  });
});

describe("timeline and brand shares", () => {
  it("look up only clients that aren't archived", async () => {
    h.clientFind.mockResolvedValue(null);
    h.dsFind.mockResolvedValue(null);
    await getPublicTimeline("tok");
    await getPublicDesignSystem("tok");
    expect(h.clientFind.mock.calls[0][0].where.status).toEqual({ not: "ARCHIVED" });
    expect(h.dsFind.mock.calls[0][0].where.client).toEqual({ status: { not: "ARCHIVED" } });
  });

  it("serve nothing for a business the gate refuses", async () => {
    h.refusal.mockResolvedValue("This business is suspended");
    h.clientFind.mockResolvedValue({ id: "c1", name: "C", workspaceId: "w1" });
    h.dsFind.mockResolvedValue({ tokens: {}, client: { name: "C", logoUrl: null, workspaceId: "w1" } });
    expect(await getPublicTimeline("tok")).toBeNull();
    expect(await getPublicDesignSystem("tok")).toBeNull();
    expect(h.refusal).toHaveBeenCalledWith("w1", "read");
  });
});
