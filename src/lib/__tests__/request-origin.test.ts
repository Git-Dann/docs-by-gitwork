import { afterEach, describe, expect, it, vi } from "vitest";
import { originFrom } from "../request-origin";

const req = (headers: Record<string, string>) => new Request("http://0.0.0.0:3000/api/x", { headers });

describe("originFrom", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("never takes the caller's X-Forwarded-Host or Host when the origin is configured", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://foundry.gitwork.co.uk");
    vi.stubEnv("AUTH_URL", "");
    expect(originFrom(req({ host: "evil.example", "x-forwarded-host": "evil.example" }))).toBe(
      "https://foundry.gitwork.co.uk",
    );
  });

  it("falls back to Host, never X-Forwarded-Host, with nothing configured", () => {
    vi.stubEnv("NEXTAUTH_URL", "");
    vi.stubEnv("AUTH_URL", "");
    expect(originFrom(req({ host: "localhost:3000", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" }))).toBe(
      "http://localhost:3000",
    );
  });
});
