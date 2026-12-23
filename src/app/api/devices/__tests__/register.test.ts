/**
 * POST /api/devices/register (§430): a mobile JWT is not enough on its own. The person must still
 * be an active member, re-read on the call, or an archived or removed person's phone could
 * register (or take over) a device token and keep getting pushes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ jwtUser: { id: "u-jwt" } as { id: string } | null, member: true, registered: [] as unknown[] }));

vi.mock("@/server/auth/request-user", () => ({ getRequestUser: vi.fn(() => state.jwtUser) }));
vi.mock("@/server/auth/effective-user", () => ({
  requireAuthedUser: vi.fn(async () => {
    if (!state.member) throw Object.assign(new Error("Your access has been removed."), { status: 403 });
    return { id: "u-member" };
  }),
}));
vi.mock("@/server/push/devices", () => ({
  registerDeviceToken: vi.fn(async (input: { userId: string }) => {
    state.registered.push(input);
    return { id: "d1", userId: input.userId, environment: "production", platform: "ios", createdAt: new Date() };
  }),
}));
vi.mock("@/server/push/apns", () => ({ isApnsConfigured: () => true }));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/devices/register/route";

const call = () =>
  POST(
    new NextRequest("https://foundry.test/api/devices/register", {
      method: "POST",
      headers: { authorization: "Bearer jwt", "content-type": "application/json" },
      body: JSON.stringify({ token: "abcdef0123", environment: "production" }),
    }),
  );

beforeEach(() => {
  state.jwtUser = { id: "u-jwt" };
  state.member = true;
  state.registered = [];
});

describe("POST /api/devices/register", () => {
  it("registers the token to the active member requireAuthedUser resolved", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(state.registered).toEqual([expect.objectContaining({ userId: "u-member", token: "abcdef0123" })]);
  });

  it("refuses someone who is no longer an active member, and registers nothing", async () => {
    state.member = false;
    const res = await call();
    expect(res.ok).toBe(false);
    expect(state.registered).toEqual([]);
  });

  it("still refuses a call with no mobile token", async () => {
    state.jwtUser = null;
    expect((await call()).status).toBe(401);
    expect(state.registered).toEqual([]);
  });
});
