import { describe, expect, it } from "vitest";
import {
  GITHUB_NEW_TOKEN_URL,
  aiCard,
  connectionCards,
  emailCard,
  githubCard,
  googleCard,
  jiraCard,
  slackCard,
  slackInstallHref,
  type ConnectionsExtras,
  type ConnectionsServices,
} from "@/lib/connection-cards";

const services = (over: Partial<ConnectionsServices> = {}): ConnectionsServices => ({
  isGitwork: false,
  canManage: true,
  slack: { configured: true, connected: false, viaFoundryApp: false, teamName: null, needsReconnect: false, lastError: null },
  google: { configured: true, restrictedApproved: false, connected: false, email: null, tier: null },
  github: { connected: false, login: null, detail: null, needsReconnect: false, lastError: null },
  ...over,
});

const extras = (over: Partial<ConnectionsExtras> = {}): ConnectionsExtras => ({
  slack: { channelCount: 0, brokenAt: null, brokenReason: null },
  github: { brokenAt: null, brokenReason: null },
  google: { peopleConnected: 0, people: 3 },
  email: { mode: "foundry", provider: null, fromAddress: null },
  ai: { mode: "foundry", provider: "ANTHROPIC", platformAllowed: true },
  jira: { configured: true, connected: 0, needsReconnect: 0 },
  ...over,
});

describe("Slack card", () => {
  it("offers Connect when the Foundry app is set up on this server", () => {
    const c = slackCard(services(), extras());
    expect(c).toMatchObject({ state: "not_connected", status: "Not connected", action: { kind: "connect" } });
  });
  it("says Not available yet, with no button, when the server has no Slack app", () => {
    const c = slackCard(services({ slack: { ...services().slack, configured: false } }), extras());
    expect(c).toMatchObject({ state: "unavailable", status: "Not available yet", action: null });
  });
  it("names the Slack and counts its channels once connected", () => {
    const s = services({ slack: { ...services().slack, connected: true, viaFoundryApp: true, teamName: "Acme" } });
    expect(slackCard(s, extras({ slack: { channelCount: 3, brokenAt: null, brokenReason: null } }))).toMatchObject({
      state: "connected",
      status: "Connected to Acme's Slack · 3 channels",
      action: { kind: "disconnect" },
    });
    expect(slackCard(s, extras({ slack: { channelCount: 1, brokenAt: null, brokenReason: null } })).status).toBe("Connected to Acme's Slack · 1 channel");
    expect(slackCard(s, extras()).status).toBe("Connected to Acme's Slack");
  });
  it("says when access was revoked and offers Reconnect", () => {
    const c = slackCard(services(), extras({ slack: { channelCount: 0, brokenAt: "2026-12-12T09:00:00Z", brokenReason: "The Foundry app was removed from Slack." } }));
    expect(c).toMatchObject({
      state: "needs_reconnect",
      status: "Needs reconnecting: access was revoked on 12 Dec",
      detail: "The Foundry app was removed from Slack.",
      action: { kind: "reconnect", label: "Reconnect" },
    });
  });
  it("offers the Foundry app in place of a pasted token, and only when the server has it", () => {
    const pasted = { ...services().slack, connected: true, viaFoundryApp: false, teamName: "Acme" };
    expect(slackCard(services({ slack: pasted }), extras()).action?.kind).toBe("replace");
    expect(slackCard(services({ slack: { ...pasted, configured: false } }), extras()).action).toBeNull();
  });
});

describe("Slack's connect link", () => {
  it("asks to replace a token still on the workspace, and carries the welcome page back", () => {
    expect(slackInstallHref(services())).toBe("/api/integrations/slack/install");
    expect(slackInstallHref(services({ slack: { ...services().slack, connected: true } }), "welcome")).toBe(
      "/api/integrations/slack/install?replace=1&from=welcome",
    );
    // A broken Foundry-app install still has its token on the workspace: Reconnect must replace it.
    expect(slackInstallHref(services({ slack: { ...services().slack, connected: true, viaFoundryApp: false } }))).toContain("replace=1");
    expect(slackInstallHref(services({ slack: { ...services().slack, connected: true, viaFoundryApp: true } }))).not.toContain("replace");
  });
});

describe("Google card", () => {
  it("is each person's own: anyone may connect, and it counts the business", () => {
    const c = googleCard(services(), extras({ google: { peopleConnected: 1, people: 3 } }));
    expect(c).toMatchObject({ adminOnly: false, state: "not_connected", action: { kind: "connect" }, detail: "1 of 3 people connected" });
  });
  it("shows who it is connected as", () => {
    const c = googleCard(services({ google: { ...services().google, connected: true, email: "sam@acme.test", tier: 1 } }), extras());
    expect(c).toMatchObject({ state: "connected", status: "Connected as sam@acme.test", action: { kind: "disconnect" } });
  });
  it("is Not available yet without the business Google client", () => {
    expect(googleCard(services({ google: { ...services().google, configured: false } }), extras())).toMatchObject({ state: "unavailable", action: null });
  });
});

describe("Email card", () => {
  it("reads Foundry's sender, the business's own, or nothing", () => {
    expect(emailCard(extras()).status).toBe("Sending from Foundry's address");
    expect(emailCard(extras({ email: { mode: "own", provider: "SMTP", fromAddress: "hello@acme.test" } }))).toMatchObject({
      state: "connected",
      status: "Sending from hello@acme.test",
      detail: "Through your own mail server.",
    });
    expect(emailCard(extras({ email: { mode: "none", provider: null, fromAddress: null } }))).toMatchObject({ state: "not_connected", status: "Not set up" });
  });
});

describe("GitHub card", () => {
  it("connects, reports, and asks for a reconnect when the token is refused", () => {
    expect(githubCard(services(), extras()).action?.kind).toBe("connect");
    expect(githubCard(services({ github: { connected: true, login: "acme-bot", detail: "4 repositories", needsReconnect: false, lastError: null } }), extras()).status).toBe(
      "Connected as acme-bot · 4 repositories",
    );
    expect(
      githubCard(services({ github: { connected: false, login: null, detail: null, needsReconnect: true, lastError: "x" } }), extras({ github: { brokenAt: null, brokenReason: null } })),
    ).toMatchObject({ state: "needs_reconnect", status: "Needs reconnecting: access was revoked", action: { kind: "reconnect" } });
  });
  it("links to a new GitHub token with Foundry's scopes filled in", () => {
    expect(GITHUB_NEW_TOKEN_URL).toBe("https://github.com/settings/tokens/new?scopes=repo,read:org&description=Foundry");
  });
});

describe("Jira card", () => {
  it("is per client, and Not available yet without the Atlassian app", () => {
    expect(jiraCard(extras({ jira: { configured: false, connected: 0, needsReconnect: 0 } }))).toMatchObject({ state: "unavailable", action: null });
    expect(jiraCard(extras({ jira: { configured: true, connected: 2, needsReconnect: 0 } })).status).toBe("Connected for 2 clients");
    expect(jiraCard(extras({ jira: { configured: true, connected: 2, needsReconnect: 1 } }))).toMatchObject({
      state: "needs_reconnect",
      status: "Needs reconnecting for 1 client",
    });
  });
});

describe("AI card", () => {
  it("uses Foundry's AI when the platform keys are allowed, else asks for a key", () => {
    expect(aiCard(extras())).toMatchObject({ state: "connected", status: "Using Foundry's AI" });
    expect(aiCard(extras({ ai: { mode: "none", provider: "ANTHROPIC", platformAllowed: false } }))).toMatchObject({
      state: "not_connected",
      action: { kind: "connect", label: "Add a key" },
    });
    expect(aiCard(extras({ ai: { mode: "own", provider: "OPENAI", platformAllowed: false } })).status).toBe("Using your own OpenAI key");
  });
});

describe("the page", () => {
  it("has one card per service, in order", () => {
    expect(connectionCards(services(), extras()).map((c) => c.id)).toEqual(["slack", "google", "email", "github", "jira", "ai"]);
  });
});
