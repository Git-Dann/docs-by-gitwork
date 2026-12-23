/** Claude is connected to the business it was approved in, not the person's default one (§467). */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ codes: [] as Record<string, unknown>[], connection: null as { update: Record<string, unknown> } | null }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/lib/prisma", () => {
  const prisma = {
    oAuthAuthCode: {
      create: async ({ data }: { data: Record<string, unknown> }) => void db.codes.push({ id: "k", usedAt: null, ...data }),
      findUnique: async ({ where }: { where: { codeHash: string } }) => db.codes.find((c) => c.codeHash === where.codeHash) ?? null,
      updateMany: async () => ({ count: 1 }),
    },
    oAuthToken: { updateMany: async () => ({ count: 0 }), create: async () => ({ id: "t" }) },
    oAuthClient: { findUniqueOrThrow: async () => ({ clientName: "Claude" }) },
    mcpConnection: { upsert: async (args: { update: Record<string, unknown> }) => void (db.connection = args) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { prisma };
});

import { consumeAuthCode, createAuthCode, issueTokens } from "@/server/oauth";

const VERIFIER = "v".repeat(50);
const codeChallenge = createHash("sha256").update(VERIFIER).digest("base64url");
const REDIRECT = "https://claude.test/cb";
const approve = () => createAuthCode({ clientId: "c", userId: "u", redirectUri: REDIRECT, scope: "mcp", codeChallenge, codeChallengeMethod: "S256", workspaceId: "biz-b" });
const exchange = (code: string) => consumeAuthCode({ code, clientId: "c", redirectUri: REDIRECT, codeVerifier: VERIFIER });

beforeEach(() => {
  db.codes = [];
  db.connection = null;
});

describe("the business a connection is approved in", () => {
  it("reaches the token step", async () => {
    const { code } = await approve();
    expect((await exchange(code)).workspaceId).toBe("biz-b");
  });
  it("can't be changed by whoever holds the code", async () => {
    const { code } = await approve();
    await expect(exchange(code.replace("biz-b", "gitwork"))).rejects.toThrow();
  });
  it("moves an existing connection when it's approved again elsewhere", async () => {
    await issueTokens({ clientId: "c", userId: "u", workspaceId: "biz-b", scope: "mcp" });
    expect(db.connection?.update).toMatchObject({ workspaceId: "biz-b", revokedAt: null });
  });
});
