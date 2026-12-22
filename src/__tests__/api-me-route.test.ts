import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `/api/me` is the iOS app's account route. Read as source, like the other gate tests: what
 * matters is that it resolves the caller the way every app route does, and that nothing about
 * paying reaches the app (App Store guideline 3.1.1).
 */

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const me = read("src/app/api/me/route.ts");
const profile = read("src/server/account-profile.ts");

describe("/api/me", () => {
  it("resolves the caller with requireAuthedUser, which accepts the mobile token and runs the workspace gate", () => {
    expect(me).toContain("requireAuthedUser(request)");
    // The browser session only: a mobile token never has one, which is why /api/account 401s the app.
    expect(me).not.toMatch(/\bauth\(\)/);
  });

  it("never sends billing, in the route or in the shared profile", () => {
    for (const [name, src] of [["route", me], ["profile", profile]] as const) {
      // Code only: the comments explain the rule and name what's left out.
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, name).not.toMatch(/billing|canManageBilling|plan\b|stripe|checkout/i);
    }
  });

  it("/api/account and /api/me share one profile builder", () => {
    expect(read("src/app/api/account/route.ts")).toContain("accountProfile(");
    expect(me).toContain("accountProfile(");
  });
});
