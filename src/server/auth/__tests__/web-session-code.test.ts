import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

/** Opening a wiki page from the iOS app already signed in (§442). */

type Row = { userId: string; workspaceId: string; codeHash: string; nextPath: string; expiresAt: Date; usedAt: Date | null };
const db = vi.hoisted(() => ({ rows: [] as Row[], active: true }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    webSessionCode: {
      create: vi.fn(async ({ data }: { data: Omit<Row, "usedAt"> }) => void db.rows.push({ usedAt: null, ...data })),
      findFirst: vi.fn(async ({ where }: { where: { codeHash: string } }) => db.rows.find((r) => r.codeHash === where.codeHash) ?? null),
      updateMany: vi.fn(
        async ({ where, data }: { where: { codeHash?: string; userId?: string; expiresAt?: { gt: Date } }; data: { usedAt: Date } }) => {
          const hit = db.rows.filter(
            (r) =>
              r.usedAt === null &&
              (!where.codeHash || r.codeHash === where.codeHash) &&
              (!where.userId || r.userId === where.userId) &&
              (!where.expiresAt || r.expiresAt > where.expiresAt.gt),
          );
          hit.forEach((r) => (r.usedAt = data.usedAt));
          return { count: hit.length };
        },
      ),
    },
    user: { findUnique: vi.fn(async () => ({ id: "u1", email: "sam@example.com", name: "Sam" })) },
  },
}));
vi.mock("@/server/auth/home-membership", () => ({
  findActiveMembershipIn: vi.fn(async () => (db.active ? { id: "m1" } : null)),
}));

import { APP_WEB_SESSION_MS, appSessionEnded, wikiPathForAppSession } from "@/lib/app-web-session";
import { issueWebSessionCode, lookUpWebSessionCode, redeemWebSessionCode, WEB_SESSION_CODE_TTL_MS } from "../web-session-code";

const now = new Date("2026-12-23T12:00:00Z");
const issue = () => issueWebSessionCode({ userId: "u1", workspaceId: "w1", nextPath: "/wiki/acme" }, now);

beforeEach(() => {
  db.rows = [];
  db.active = true;
});

describe("a web-session code", () => {
  it("signs in the person and the business it was issued for, once", async () => {
    const { code } = await issue();
    expect(await redeemWebSessionCode(code, now)).toEqual({ id: "u1", email: "sam@example.com", name: "Sam", workspaceId: "w1" });
    expect(await redeemWebSessionCode(code, now)).toBeNull();
  });

  it("only one of two redemptions at the same moment wins", async () => {
    const { code } = await issue();
    const both = await Promise.all([redeemWebSessionCode(code, now), redeemWebSessionCode(code, now)]);
    expect(both.filter(Boolean)).toHaveLength(1);
  });

  it("is refused after a minute", async () => {
    const { code } = await issue();
    expect(await redeemWebSessionCode(code, new Date(now.getTime() + WEB_SESSION_CODE_TTL_MS))).toBeNull();
  });

  it("is refused once the person has been archived, even within the minute", async () => {
    const { code } = await issue();
    db.active = false;
    expect(await redeemWebSessionCode(code, now)).toBeNull();
  });

  it("stores only a hash, and a newer code cancels the last one", async () => {
    const first = await issue();
    expect(JSON.stringify(db.rows)).not.toContain(first.code);
    await issue();
    expect(await redeemWebSessionCode(first.code, now)).toBeNull();
  });

  it("looking a code up does not use it, and an unknown or empty one is nothing", async () => {
    const { code } = await issue();
    expect((await lookUpWebSessionCode(code))?.nextPath).toBe("/wiki/acme");
    expect(await redeemWebSessionCode(code, now)).not.toBeNull();
    expect(await lookUpWebSessionCode("nope")).toBeNull();
    expect(await redeemWebSessionCode("", now)).toBeNull();
  });
});

describe("the page a code may open", () => {
  it("is a client's wiki, with its section", () => {
    expect(wikiPathForAppSession("/wiki/acme")).toBe("/wiki/acme");
    expect(wikiPathForAppSession("/wiki/acme?section=code&page=p1")).toBe("/wiki/acme?section=code&page=p1");
  });

  it.each([
    "/app/settings",
    "/wiki/",
    "/wiki/../app/settings",
    "/wiki/%2e%2e/app/settings",
    "/wiki/acme/../../api/me",
    "//evil.example/wiki/acme",
    "https://evil.example/wiki/acme",
    "/wiki/\\evil.example",
    "/wiki/\t/evil.example",
    "/wikis/acme",
    42,
    null,
  ])("is never %s", (path) => {
    expect(wikiPathForAppSession(path)).toBeNull();
  });
});

describe("the session it opens", () => {
  it("ends at its own time; every other session is untouched", () => {
    const t = now.getTime();
    expect(appSessionEnded({ appSessionEndsAt: t + APP_WEB_SESSION_MS }, t)).toBe(false);
    expect(appSessionEnded({ appSessionEndsAt: t }, t)).toBe(true);
    expect(appSessionEnded({ id: "u1" }, t)).toBe(false);
    expect(appSessionEnded(null, t)).toBe(false);
  });

  it("both jwt callbacks check the end before anything else", () => {
    for (const [file, start] of [["src/auth.ts", "async jwt("], ["src/auth.config.ts", "    jwt("]]) {
      const src = readFileSync(file, "utf8");
      const body = src.slice(src.indexOf(start));
      expect(body.indexOf("if (appSessionEnded(token)) return null;"), file).toBeGreaterThan(-1);
      expect(body.indexOf("if (appSessionEnded(token)) return null;"), file).toBeLessThan(300);
    }
  });

  it("creates and promotes nobody, and re-reads the active membership", () => {
    const src = readFileSync("src/auth.ts", "utf8");
    const jwt = src.slice(src.indexOf("async jwt("));
    const branch = jwt.slice(jwt.indexOf("account?.provider === APP_WEB_SESSION_PROVIDER"), jwt.indexOf("// Subsequent reads"));
    expect(branch).toMatch(/findActiveMembershipIn\(/);
    expect(branch).toMatch(/if \(!membership\) return null;/);
    expect(branch).not.toMatch(/\.create\(|\.update\(|SUPER_ADMIN/);
  });
});
