import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signToken, verifyToken } from "@/server/signed-token";

/** Signed tokens for the support cookie and the export link (CLAUDE.md §420). */

beforeEach(() => vi.stubEnv("AUTH_SECRET", "secret-one"));
afterEach(() => vi.unstubAllEnvs());

describe("signed tokens", () => {
  it("round-trip their payload", () => {
    expect(verifyToken("support-view", signToken("support-view", { g: "g1", n: 2 }))).toEqual({ g: "g1", n: 2 });
  });

  it("refuse a token signed for the other purpose", () => {
    expect(verifyToken("deletion-export", signToken("support-view", { g: "g1" }))).toBeNull();
  });

  it("refuse an edited payload or signature", () => {
    const t = signToken("support-view", { w: "acme" });
    const [, sig] = t.split(".");
    const forged = `${Buffer.from(JSON.stringify({ w: "other" })).toString("base64url")}.${sig}`;
    expect(verifyToken("support-view", forged)).toBeNull();
    expect(verifyToken("support-view", `${t}x`)).toBeNull();
    expect(verifyToken("support-view", `${t}.extra`)).toBeNull();
  });

  it("refuse one signed with another secret, and junk, without throwing", () => {
    const t = signToken("support-view", { g: "g1" });
    vi.stubEnv("AUTH_SECRET", "secret-two");
    expect(verifyToken("support-view", t)).toBeNull();
    for (const junk of [null, undefined, "", ".", "a.b", "x".repeat(3000)]) expect(verifyToken("support-view", junk)).toBeNull();
  });
});
