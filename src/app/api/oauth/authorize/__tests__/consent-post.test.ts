/**
 * §430: the consent POST defaulted a missing `decision` to "approve" and accepted a POST from
 * any site. A forged form could mint an auth code for a signed-in user's account.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createAuthCode = vi.hoisted(() => vi.fn(async () => ({ code: "CODE" })));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1", workspaceId: "w1" } }) }));
vi.mock("@/server/oauth", () => ({
  assertMcpEnabled: async () => {},
  createAuthCode,
  findClientById: async () => ({ clientName: "Claude", logoUri: null }),
  isAllowedRedirectUri: () => true,
  parseScope: () => ["mcp"],
  formatScope: (s: string[]) => s.join(" "),
  OAuthError: class extends Error {},
}));
vi.mock("@/server/mcp/auth", () => ({
  mcpEnabledFor: async () => true,
  resolveEffectiveUserById: async () => ({ id: "u1", workspaceId: "w1" }),
}));
vi.mock("@/server/auth/effective-user", () => ({ canConnectMcp: () => true }));

import { POST } from "../route";

const ORIGIN = "https://foundry.test";

function post(fields: Record<string, string>, headers: Record<string, string> = {}) {
  const form = new FormData();
  const base = {
    response_type: "code",
    client_id: "c1",
    redirect_uri: "https://claude.test/cb",
    scope: "mcp",
    state: "s",
    code_challenge: "x",
    code_challenge_method: "S256",
  };
  for (const [k, v] of Object.entries({ ...base, ...fields })) form.set(k, v);
  return POST(new Request(`${ORIGIN}/api/oauth/authorize`, { method: "POST", body: form, headers }));
}

beforeEach(() => {
  process.env.NEXTAUTH_URL = ORIGIN;
  createAuthCode.mockClear();
});

describe("OAuth consent POST", () => {
  it("mints a code when Approve is pressed on our own page", async () => {
    const res = await post({ decision: "approve" }, { origin: ORIGIN, "sec-fetch-site": "same-origin" });
    expect(res.headers.get("location")).toContain("code=CODE");
  });

  it("denies when no decision is sent", async () => {
    const res = await post({}, { origin: ORIGIN });
    expect(res.headers.get("location")).toContain("error=access_denied");
    expect(createAuthCode).not.toHaveBeenCalled();
  });

  it("refuses a POST from another site", async () => {
    const res = await post({ decision: "approve" }, { origin: "https://evil.test" });
    expect(res.status).toBe(403);
    expect(createAuthCode).not.toHaveBeenCalled();
  });

  it("refuses a cross-site POST flagged by Sec-Fetch-Site", async () => {
    const res = await post({ decision: "approve" }, { "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(403);
    expect(createAuthCode).not.toHaveBeenCalled();
  });
});
