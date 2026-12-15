import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IDS, identity } from "../../tests/isolation/fixtures";

// The browser smoke suite (scripts/smoke.mjs) signs in as the isolation fixtures' business A. It is
// plain Node, so it spells the ids out; when §369 made them cuid-shaped, every smoke page went to
// 401. This keeps the two in step.
describe("the smoke suite signs in as a seeded user", () => {
  it("uses business A's user, email, workspace and client slug", () => {
    const src = readFileSync(join(__dirname, "../../scripts/smoke.mjs"), "utf8");
    const user = /const USER = \{ id: '([^']+)', email: '([^']+)', name: '[^']+', workspaceId: '([^']+)' \}/.exec(src);
    expect(user, "could not read USER from scripts/smoke.mjs").not.toBeNull();
    expect(user![1]).toBe(IDS.a.user);
    expect(user![2]).toBe(identity("a").email);
    expect(user![3]).toBe(IDS.a.workspace);
    expect(/const CLIENT_SLUG = '([^']+)'/.exec(src)?.[1]).toBe(IDS.a.clientSlug);
  });
});
