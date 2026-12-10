import { describe, expect, it } from "vitest";
import { describeChanges, summarise, targetDetail } from "@/components/settings/audit-log-section";

/**
 * The audit log reads as sentences, not as raw ids and JSON (Settings audit, Dec 2026): it showed
 * `oauthClient:cmvyojts…` and `{"role":"ADMIN"}` where a person wanted "Dan connected an AI app".
 */
const dan = { id: "u1", name: "Dan Lindsay", email: "dan@example.com" };

describe("audit log wording", () => {
  it("says who did what for a known action, with no opaque id", () => {
    const entry = { action: "integration.mcp.connected", target: "oauthClient:cmvyojts1234abcd", actor: dan };
    expect(summarise(entry)).toBe("Dan Lindsay connected an AI app through MCP");
    expect(targetDetail(entry.target)).toBeNull();
  });

  it("names the key that changed", () => {
    expect(summarise({ action: "settings.ai_key.rotated", target: "workspace.anthropicApiKey", actor: dan })).toBe(
      "Dan Lindsay changed the Claude key",
    );
    expect(targetDetail("workspace.anthropicApiKey")).toBeNull();
  });

  it("tells a permissions change from a role change", () => {
    expect(summarise({ action: "team.member.role_changed", target: "user:cmabcdefgh12:permissions", actor: dan })).toBe(
      "Dan Lindsay changed a member's permissions",
    );
  });

  it("falls back to the action in words, and to Foundry with no actor", () => {
    expect(summarise({ action: "something.new.happened", target: null, actor: null })).toBe("Foundry: Something new happened");
  });

  it("shows before/after as field: old → new", () => {
    expect(describeChanges({ role: "STAFF" }, { role: "ADMIN" })).toEqual(["Role: STAFF → ADMIN"]);
    expect(describeChanges(null, { showDevRates: true })).toEqual(["Show dev rates: on"]);
    expect(describeChanges({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual(["B: 2 → 3"]);
    expect(describeChanges(null, null)).toEqual([]);
  });

  it("falls back to JSON for nested values", () => {
    expect(describeChanges(null, { permissionOverrides: { "pulse.view": true } })).toEqual([
      'Permission overrides: {"pulse.view":true}',
    ]);
  });
});
