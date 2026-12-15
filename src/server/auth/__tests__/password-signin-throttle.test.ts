/** §353: the web password sign-in is throttled per IP and per email, like the iOS one. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const buckets = new Map<string, number>();
vi.mock("@/server/rate-limit", async () => {
  class RateLimitedError extends Error {}
  return {
    RateLimitedError,
    clientIpFrom: (h: Headers) => h.get("x-real-ip"),
    assertWithinRateLimit: vi.fn(async ({ bucket, max }: { bucket: string; max: number }) => {
      const n = buckets.get(bucket) ?? 0;
      if (n >= max) throw new RateLimitedError("slow down");
      buckets.set(bucket, n + 1);
    }),
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { PASSWORD_SIGNIN_MAX_PER_EMAIL, passwordSignInAllowed } from "@/server/auth/password-login";

describe("passwordSignInAllowed", () => {
  beforeEach(() => buckets.clear());

  it("refuses an email after its limit, whatever the IP", async () => {
    for (let i = 0; i < PASSWORD_SIGNIN_MAX_PER_EMAIL; i += 1) {
      expect(await passwordSignInAllowed("Guest@Client.com", new Headers({ "x-real-ip": `10.0.0.${i}` }))).toBe(true);
    }
    expect(await passwordSignInAllowed("guest@client.com", new Headers({ "x-real-ip": "10.0.0.99" }))).toBe(false);
  });

  it("refuses an IP after its limit, across emails", async () => {
    const h = new Headers({ "x-real-ip": "203.0.113.7" });
    for (let i = 0; i < 30; i += 1) expect(await passwordSignInAllowed(`a${i}@x.com`, h)).toBe(true);
    expect(await passwordSignInAllowed("new@x.com", h)).toBe(false);
  });
});
