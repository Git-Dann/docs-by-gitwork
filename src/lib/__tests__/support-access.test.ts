import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MAX_GRANT_DAYS, SupportAccessError, grantExpiry, grantIsLive, supportEndsLabel, supportViewAllows } from "@/lib/support-access";

/** Support access with consent (CLAUDE.md §420): the pure rules the middleware and server share. */

const NOW = new Date("2027-01-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("how long a grant lasts", () => {
  it("24 hours and 7 days", () => {
    expect(grantExpiry("24h", null, NOW).getTime()).toBe(NOW.getTime() + DAY);
    expect(grantExpiry("7d", null, NOW).getTime()).toBe(NOW.getTime() + 7 * DAY);
  });

  it("a chosen day runs to its end, and may be up to 30 days away", () => {
    expect(grantExpiry("custom", "2027-01-20", NOW).toISOString()).toBe("2027-01-20T23:59:59.999Z");
    expect(() => grantExpiry("custom", "2027-02-08", NOW)).not.toThrow();
  });

  it("refuses more than 30 days, the past, and nothing at all", () => {
    expect(() => grantExpiry("custom", "2027-02-10", NOW)).toThrow(`${MAX_GRANT_DAYS} days at most`);
    expect(() => grantExpiry("custom", "2027-01-01", NOW)).toThrow(SupportAccessError);
    expect(() => grantExpiry("custom", "", NOW)).toThrow(SupportAccessError);
    expect(() => grantExpiry("custom", "not a date", NOW)).toThrow(SupportAccessError);
  });

  it("is live only before it ends and until it is revoked", () => {
    expect(grantIsLive({ expiresAt: new Date(NOW.getTime() + 1000), revokedAt: null }, NOW)).toBe(true);
    expect(grantIsLive({ expiresAt: new Date(NOW.getTime() - 1000), revokedAt: null }, NOW)).toBe(false);
    expect(grantIsLive({ expiresAt: new Date(NOW.getTime() + 1000), revokedAt: NOW }, NOW)).toBe(false);
  });
});

describe("what a support view may do", () => {
  it("reads anything", () => {
    for (const m of ["GET", "HEAD", "OPTIONS", "get"]) expect(supportViewAllows(m, "/api/clients")).toBe(true);
  });

  it("writes nothing, the MCP and the public routes included", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(supportViewAllows(m, "/api/clients")).toBe(false);
      expect(supportViewAllows(m, "/api/mcp")).toBe(false);
      expect(supportViewAllows(m, "/api/billing/checkout")).toBe(false);
      expect(supportViewAllows(m, "/api/help/requests")).toBe(false);
      expect(supportViewAllows(m, "/api/platform/workspaces/w1/notes")).toBe(false);
    }
  });

  it("except its own controls and signing out, segment-anchored", () => {
    expect(supportViewAllows("DELETE", "/api/help/session")).toBe(true);
    expect(supportViewAllows("POST", "/api/help/session")).toBe(true);
    expect(supportViewAllows("POST", "/api/auth/signout")).toBe(true);
    expect(supportViewAllows("POST", "/api/help/sessionx")).toBe(false);
  });

  it("the middleware refuses a write whenever the cookie is there, before anything else in /api", () => {
    const src = readFileSync("src/middleware.ts", "utf8");
    const block = src.indexOf("req.cookies.get(SUPPORT_COOKIE)?.value && !supportViewAllows(req.method, pathname)");
    expect(block).toBeGreaterThan(0);
    // Ahead of the public-path and auth checks, so no route escapes it.
    expect(block).toBeLessThan(src.indexOf("const isPublic = isPublicApiPath(pathname);"));
  });
});

it("says when a view ends in UK time, with the day when it isn't today", () => {
  expect(supportEndsLabel("2027-01-10T14:30:00Z", NOW)).toBe("14:30");
  expect(supportEndsLabel("2027-01-11T09:05:00Z", NOW)).toBe("11 Jan, 09:05");
});
