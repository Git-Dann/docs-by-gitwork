import { describe, expect, it, vi } from "vitest";

// The module's imports reach the database and next-auth; the decision under test uses neither.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/github-scope", () => ({ withWorkspaceGithub: vi.fn() }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/pulse", () => ({ createPulseScanRecord: vi.fn(), runAnalysis: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listAdminEmails: vi.fn(), escapeHtml: (s: string) => s }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: vi.fn() }));
vi.mock("@/server/pulse-agents/monitor-digest", () => ({ MAX_DIGEST_RECIPIENTS: 10, maybeSendWeeklyDigest: vi.fn(), parseDigestEmails: vi.fn() }));

import { evaluateMonitorAlert } from "../monitor";

const base = { prevScore: 80, newScore: 80, alertThreshold: 5, labels: { rls: "Row-level security is on" } };

describe("a Pulse monitor's alert (§468)", () => {
  it("calls nothing new on the first run, which has nothing to compare with", () => {
    expect(evaluateMonitorAlert({ ...base, prevScore: null, prevCriticalKeys: null, newCriticalKeys: ["rls", "hsts"] }).alert).toBe(false);
  });
  it("still alerts on a new problem after a clean run, by its name", () => {
    const d = evaluateMonitorAlert({ ...base, prevCriticalKeys: [], newCriticalKeys: ["rls"] });
    expect(d.alert).toBe(true);
    expect(d.reasons).toEqual(["1 new confirmed problem: Row-level security is on"]);
  });
  it("still alerts when the score falls past the threshold", () => {
    expect(evaluateMonitorAlert({ ...base, newScore: 74, prevCriticalKeys: null, newCriticalKeys: [] }).alert).toBe(true);
  });
  it("doesn't call it a fall when the scoring changed, but still names a new problem", () => {
    expect(evaluateMonitorAlert({ ...base, newScore: 40, scoringChanged: true, prevCriticalKeys: ["hsts"], newCriticalKeys: ["hsts"] })).toMatchObject({ alert: false, scoreDrop: 0 });
    expect(evaluateMonitorAlert({ ...base, newScore: 40, scoringChanged: true, prevCriticalKeys: [], newCriticalKeys: ["rls"] }).reasons).toEqual(["1 new confirmed problem: Row-level security is on"]);
  });
});
