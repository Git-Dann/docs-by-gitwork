/**
 * The Slack manifests in docs/ are what scripts/slack-manifest.ts prints for production (§426),
 * and the shared app asks Slack for exactly the scopes its manifest lists.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHARED_APP_SCOPES, SHARED_APP_DESCRIPTION, SHARED_APP_LONG_DESCRIPTION, buildSlackManifest, slackManifestJson } from "@/lib/slack-manifest";
import { SLACK_BOT_SCOPES } from "@/server/slack/oauth";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("Slack manifests", () => {
  it("docs/slack-app-manifest.multi.json is the generator's output for the shared app", () => {
    expect(read("docs/slack-app-manifest.multi.json")).toBe(slackManifestJson("shared"));
  });

  it("docs/slack-app-manifest.json is the generator's output for Gitwork's own app", () => {
    expect(read("docs/slack-app-manifest.json")).toBe(slackManifestJson("gitwork"));
  });

  it("Gitwork's own app keeps its name, scopes and URLs", () => {
    const m = buildSlackManifest("gitwork");
    expect(m.display_information.name).toBe("Foundry by Gitwork");
    expect(m.settings.event_subscriptions.request_url).toBe("https://foundry.gitwork.co.uk/api/webhooks/slack/events");
    expect(m.settings.event_subscriptions.bot_events).not.toContain("app_uninstalled");
  });

  it("the install asks for exactly the shared manifest's scopes, each with a reason", () => {
    expect([...SLACK_BOT_SCOPES]).toEqual(buildSlackManifest("shared").oauth_config.scopes.bot);
    for (const s of SHARED_APP_SCOPES) expect(s.why.length, s.scope).toBeGreaterThan(20);
  });

  it("every URL follows the base, and nothing is left pointing at production", () => {
    const json = slackManifestJson("shared", "https://staging.example.com/");
    expect(json).not.toContain("foundry.gitwork.co.uk");
    const m = buildSlackManifest("shared", "https://staging.example.com");
    expect(m.oauth_config.redirect_urls).toEqual(["https://staging.example.com/api/integrations/slack/callback"]);
    expect(m.features.slash_commands?.[0].url).toBe("https://staging.example.com/api/webhooks/slack/commands");
  });

  it("refuses a plain-http base Slack would reject", () => {
    expect(() => buildSlackManifest("shared", "http://foundry.example.com")).toThrow(/https/);
  });

  it("the shared app hears about being uninstalled, so the business's connection is cleared", () => {
    expect(buildSlackManifest("shared").settings.event_subscriptions.bot_events).toEqual(
      expect.arrayContaining(["app_uninstalled", "tokens_revoked"]),
    );
  });

  it("fits Slack's limits: description 140 characters, long description 175 to 4,000", () => {
    const d = buildSlackManifest("shared").display_information;
    expect(SHARED_APP_DESCRIPTION.length).toBeLessThanOrEqual(140);
    expect(d.long_description.length).toBeGreaterThanOrEqual(175);
    expect(d.long_description.length).toBeLessThanOrEqual(4000);
  });

  it("the Marketplace listing pastes the manifest's own descriptions and every scope", () => {
    const listing = read("docs/marketplaces/slack/listing.md");
    expect(listing).toContain("```\n" + SHARED_APP_DESCRIPTION + "\n```");
    expect(listing).toContain("```\n" + SHARED_APP_LONG_DESCRIPTION + "\n```");
    for (const s of SHARED_APP_SCOPES) expect(listing).toContain(`| \`${s.scope}\` |`);
  });
});
