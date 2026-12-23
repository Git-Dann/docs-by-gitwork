import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** The two ends of the iOS app's signed-in wiki link (§442). */

const state = vi.hoisted(() => ({
  appUser: null as { id: string } | null,
  session: null as { user: { id: string } } | null,
  issued: { userId: "u1", nextPath: "/wiki/acme?section=code" } as { userId: string; nextPath: string } | null,
}));
const signIn = vi.hoisted(() => vi.fn(async () => "/"));
const issueWebSessionCode = vi.hoisted(() => vi.fn(async () => ({ code: "abc", expiresAt: new Date("2026-12-23T12:01:00Z") })));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => state.session), signIn }));
vi.mock("@/server/auth/effective-user", () => ({ requireAuthedUser: vi.fn(async () => ({ id: "u1", workspaceId: "w1" })) }));
vi.mock("@/server/auth/request-user", () => ({ getRequestUser: vi.fn(() => state.appUser) }));
vi.mock("@/server/rate-limit", () => ({ assertWithinRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/server/auth/web-session-code", () => ({ issueWebSessionCode, lookUpWebSessionCode: vi.fn(async () => state.issued) }));

import { POST } from "../route";
import { GET } from "@/app/api/auth/web-session/route";

const ask = (path: unknown) =>
  POST(new NextRequest("http://localhost:3000/api/me/web-session", { method: "POST", body: JSON.stringify({ path }) }));
const open = (headers: Record<string, string> = {}) =>
  GET(new NextRequest("http://localhost:3000/api/auth/web-session?code=abc", { headers: { host: "localhost:3000", ...headers } }));

beforeEach(() => {
  state.appUser = { id: "u1" };
  state.session = null;
  state.issued = { userId: "u1", nextPath: "/wiki/acme?section=code" };
  signIn.mockReset();
  signIn.mockResolvedValue("/");
  issueWebSessionCode.mockClear();
});

describe("asking for a link", () => {
  it("gives the app one for a wiki page", async () => {
    const res = await ask("/wiki/acme?section=code");
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain("/api/auth/web-session?code=abc");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(issueWebSessionCode).toHaveBeenCalledWith({ userId: "u1", workspaceId: "w1", nextPath: "/wiki/acme?section=code" });
  });

  it("refuses an API key or a browser session", async () => {
    state.appUser = null;
    expect((await ask("/wiki/acme")).status).toBe(403);
    expect(issueWebSessionCode).not.toHaveBeenCalled();
  });

  it("refuses any other page", async () => {
    expect((await ask("/app/settings")).status).toBe(400);
    expect(issueWebSessionCode).not.toHaveBeenCalled();
  });
});

describe("opening the link", () => {
  it("signs in and goes to the page the code was issued for", async () => {
    const res = await open({ "sec-fetch-site": "none" });
    expect(signIn).toHaveBeenCalledWith("app-web-session", { code: "abc", redirect: false });
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe("/wiki/acme?section=code");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("never signs anyone in from another website's link", async () => {
    await open({ "sec-fetch-site": "cross-site" });
    expect(signIn).not.toHaveBeenCalled();
  });

  it("leaves a browser that is already signed in as it is", async () => {
    state.session = { user: { id: "someone-else" } };
    await open();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("a refused code still goes to its page, and an unknown one to sign-in", async () => {
    signIn.mockRejectedValue(new Error("CredentialsSignin"));
    expect((await open()).headers.get("location")).toContain("/wiki/acme");
    state.issued = null;
    expect((await open()).headers.get("location")).toContain("/login");
  });
});
