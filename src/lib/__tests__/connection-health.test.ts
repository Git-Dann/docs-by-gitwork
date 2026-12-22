import { describe, expect, it } from "vitest";
import {
  brokenOnLabel,
  githubProbeVerdict,
  isBrokenConnection,
  reconnectAlertCopy,
  shouldAlert,
  slackProbeVerdict,
} from "@/lib/connection-health";

describe("a broken connection", () => {
  it("is one the provider refused, never one a person disconnected", () => {
    expect(isBrokenConnection({ status: "NEEDS_RECONNECT", lastError: null })).toBe(true);
    expect(isBrokenConnection({ status: "DISCONNECTED", lastError: "The Foundry app was removed from Slack." })).toBe(true);
    expect(isBrokenConnection({ status: "DISCONNECTED", lastError: null })).toBe(false);
    expect(isBrokenConnection({ status: "CONNECTED", lastError: "old" })).toBe(false);
  });
  it("alerts once: not again while alertedAt is set", () => {
    expect(shouldAlert({ status: "NEEDS_RECONNECT", lastError: null, alertedAt: null })).toBe(true);
    expect(shouldAlert({ status: "NEEDS_RECONNECT", lastError: null, alertedAt: new Date() })).toBe(false);
    expect(shouldAlert({ status: "CONNECTED", lastError: null, alertedAt: null })).toBe(false);
  });
});

describe("probes", () => {
  it("treat only a definite refusal as broken", () => {
    expect(slackProbeVerdict({ ok: true })).toBe("ok");
    expect(slackProbeVerdict({ ok: false, error: "invalid_auth" })).toBe("broken");
    expect(slackProbeVerdict({ ok: false, error: "token_revoked" })).toBe("broken");
    expect(slackProbeVerdict({ ok: false, error: "ratelimited" })).toBe("unknown");
    expect(slackProbeVerdict({ ok: false, error: "network" })).toBe("unknown");
    expect(githubProbeVerdict(200)).toBe("ok");
    expect(githubProbeVerdict(401)).toBe("broken");
    expect(githubProbeVerdict(503)).toBe("unknown");
    expect(githubProbeVerdict(403)).toBe("unknown");
  });
});

describe("the alert's words", () => {
  it("name the service, the business and the day", () => {
    const copy = reconnectAlertCopy({ provider: "GITHUB", businessName: "Acme", reason: "GitHub refused the token.", on: new Date("2026-12-12T10:00:00Z") });
    expect(copy.title).toBe("GitHub needs reconnecting");
    expect(copy.body).toBe("Foundry lost its access to Acme's GitHub on 12 Dec: GitHub refused the token. Reconnect it in Settings.");
    expect(brokenOnLabel(null)).toBeNull();
  });
});
