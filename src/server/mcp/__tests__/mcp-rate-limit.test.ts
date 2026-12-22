/**
 * /api/mcp allows 120 requests a minute per access token (§426), then answers 429 with a
 * Retry-After. Run through the real route and the real Postgres limiter, against an in-memory
 * `RateLimitHit` table.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  hits: [] as Array<{ bucket: string; createdAt: Date }>,
  validTokens: new Set<string>(["foundry_at_alpha", "foundry_at_beta"]),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    rateLimitHit: {
      count: vi.fn(async ({ where }: { where: { bucket: string; createdAt: { gte: Date } } }) =>
        db.hits.filter((h) => h.bucket === where.bucket && h.createdAt >= where.createdAt.gte).length,
      ),
      create: vi.fn(async ({ data }: { data: { bucket: string } }) => {
        db.hits.push({ bucket: data.bucket, createdAt: new Date() });
        return {};
      }),
      findFirst: vi.fn(async ({ where }: { where: { bucket: string; createdAt: { gte: Date } } }) => {
        const rows = db.hits
          .filter((h) => h.bucket === where.bucket && h.createdAt >= where.createdAt.gte)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        return rows[0] ?? null;
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  },
}));
vi.mock("@/server/oauth", () => ({
  assertMcpEnabled: vi.fn(async () => undefined),
  OAuthError: class extends Error {},
}));
vi.mock("@/server/mcp/auth", () => ({
  validateMcpBearer: vi.fn(async (req: Request) => {
    const token = (req.headers.get("authorization") ?? "").slice(7);
    return db.validTokens.has(token) ? { id: "u1", workspaceId: "w1" } : null;
  }),
}));
vi.mock("@/server/workspaces/gate", () => ({
  assertWorkspaceUsable: vi.fn(async () => undefined),
  isWorkspaceGateError: () => false,
}));
vi.mock("@/server/mcp/handler", () => ({
  dispatch: vi.fn(async (_u: unknown, body: { id: number }) => ({ jsonrpc: "2.0", id: body.id, result: {} })),
}));

import { POST } from "@/app/api/mcp/route";
import { MCP_RATE_LIMIT, mcpRateBucket } from "../rate-limit";

function call(token: string) {
  return POST(
    new Request("https://foundry.test/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    }),
  );
}

beforeEach(() => {
  db.hits = [];
});

describe("the MCP per-token rate limit", () => {
  it("is 120 a minute", () => {
    expect(MCP_RATE_LIMIT).toEqual({ max: 120, windowMs: 60_000 });
  });

  it("lets 120 requests through, then refuses the next with 429 and a Retry-After", async () => {
    for (let i = 0; i < 120; i++) expect((await call("foundry_at_alpha")).status).toBe(200);
    const refused = await call("foundry_at_alpha");
    expect(refused.status).toBe(429);
    const wait = Number(refused.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
    const body = await refused.json();
    expect(body.error.message).toMatch(/120 a minute/);
  });

  it("counts each token on its own", async () => {
    for (let i = 0; i < 121; i++) await call("foundry_at_alpha");
    expect((await call("foundry_at_beta")).status).toBe(200);
  });

  it("lets a token back in once its oldest calls are a minute old", async () => {
    const old = new Date(Date.now() - 61_000);
    db.hits = Array.from({ length: 120 }, () => ({ bucket: mcpRateBucket("foundry_at_alpha"), createdAt: old }));
    expect((await call("foundry_at_alpha")).status).toBe(200);
  });

  it("an invalid token gets 401 and fills no bucket", async () => {
    const res = await call("foundry_at_forged");
    expect(res.status).toBe(401);
    expect(db.hits).toEqual([]);
  });

  it("never stores the token itself", async () => {
    await call("foundry_at_alpha");
    expect(db.hits[0].bucket).not.toContain("foundry_at_alpha");
    expect(db.hits[0].bucket).toMatch(/^mcp:token:[0-9a-f]{32}$/);
  });
});
