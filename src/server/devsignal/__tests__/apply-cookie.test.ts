// §435: the /apply access cookie is an HMAC keyed by AUTH_SECRET, not a bare hash of the password.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn() }));
vi.mock("@/server/devsignal/assessment", () => ({ createAssessment: vi.fn() }));

const { accessCookieValue, isAccessCookieValid, isPasswordCorrect } = await import("@/server/devsignal/apply");

describe("devsignal access cookie", () => {
  const saved = process.env.AUTH_SECRET;
  afterEach(() => {
    process.env.AUTH_SECRET = saved;
  });

  it("is not the old sha256 of the password, and depends on the server secret", () => {
    process.env.AUTH_SECRET = "secret-one";
    const one = accessCookieValue();
    const oldStyle = createHash("sha256").update("devsignal:gitwork-devsignal").digest("hex").slice(0, 40);
    expect(one).not.toBe(oldStyle);
    expect(isAccessCookieValid(one)).toBe(true);
    process.env.AUTH_SECRET = "secret-two";
    expect(accessCookieValue()).not.toBe(one);
    expect(isAccessCookieValid(one)).toBe(false);
  });

  it("stays shut on production until a password is set, as the fallback is public", () => {
    process.env.AUTH_SECRET = "secret-one";
    const open = accessCookieValue();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEVSIGNAL_ACCESS_PASSWORD", "");
    expect(accessCookieValue()).toBeNull();
    expect(isPasswordCorrect("gitwork-devsignal")).toBe(false);
    expect(isAccessCookieValid(open)).toBe(false);
    vi.stubEnv("DEVSIGNAL_ACCESS_PASSWORD", "real-one");
    expect(isPasswordCorrect("real-one")).toBe(true);
    vi.unstubAllEnvs();
  });
});
