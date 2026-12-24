// "Pulse couldn't open it" is not a score of 0, and two scores made by different rules are not a trend.
import { describe, expect, it } from "vitest";
import { rivalScore, scoringChanged, unreadFromCaps, unreadFromChecks, unreadFromStored } from "@/lib/pulse-unread";
import { buildProjects } from "@/lib/pulse-projects";
import { scanChanges } from "@/lib/pulse-scan-list";
import { computeScoreBreakdown } from "@/server/pulse-checks/score-breakdown";
import type { PulseScanCheckInput, PulseScanListItem } from "@/types/pulse";

const blocked = [
  { checkKey: "ssl_valid", status: "PASS" },
  { checkKey: "target_content_accessible", status: "INCONCLUSIVE" },
];

describe("was it readable?", () => {
  it("is not, when the page or the repository never opened", () => {
    expect(unreadFromChecks(blocked)).toBe("site");
    expect(unreadFromChecks([{ checkKey: "repo_accessible", status: "FAIL" }])).toBe("repo");
  });

  it("is, for a product that was read, however badly it did", () => {
    expect(unreadFromChecks([{ checkKey: "target_content_accessible", status: "PASS" }, { checkKey: "ssl_valid", status: "FAIL" }])).toBeNull();
    expect(unreadFromChecks([])).toBeNull();
  });

  it("reads a stored breakdown the scoring really writes", () => {
    const stored = computeScoreBreakdown(blocked.map((c) => ({ ...c, category: "Security", label: c.checkKey })) as PulseScanCheckInput[]);
    expect(unreadFromCaps(stored.capsApplied)).toBe("site");
  });

  it("leaves an ordinary cap alone, even one that reaches 0", () => {
    expect(unreadFromCaps([{ cap: 74, reason: "1 to fix first and 3 to fix next" }])).toBeNull();
    expect(unreadFromCaps([{ cap: 0, reason: "40 to fix first" }])).toBeNull();
    expect(unreadFromStored({ healthScore: 0, scoreVersion: "pulse-score-v4", capsApplied: [{ cap: 0, reason: "40 to fix first" }] })).toBeNull();
    expect(unreadFromStored({ healthScore: 0, scoreVersion: "pulse-score-v3", capsApplied: [] })).toBeNull();
  });

  it("reads a 0 with no breakdown at all, from the oldest scans, as not opened", () => {
    expect(unreadFromStored({ healthScore: 0, inputType: "URL", scoreVersion: null, capsApplied: null })).toBe("site");
    expect(unreadFromStored({ healthScore: 0, inputType: "GITHUB_REPO", scoreVersion: null, capsApplied: null })).toBe("repo");
    expect(unreadFromStored({ healthScore: 61, inputType: "URL", scoreVersion: null, capsApplied: null })).toBeNull();
  });

  it("gives a rival nobody could open no score, and a real 0 its 0", () => {
    expect(rivalScore({ healthScore: 0, checksPass: 0, checksWarn: 1, checksFail: 1 })).toBeNull();
    expect(rivalScore({ healthScore: null, checksPass: 0, checksWarn: 0, checksFail: 0 })).toBeNull();
    expect(rivalScore({ healthScore: 0, checksPass: 20, checksWarn: 10, checksFail: 60 })).toBe(0);
  });

  it("knows when the rules moved, including from before versions were kept", () => {
    expect(scoringChanged("pulse-score-v3", "pulse-score-v4")).toBe(true);
    expect(scoringChanged(null, "pulse-score-v4")).toBe(true);
    expect(scoringChanged("pulse-score-v4", "pulse-score-v4")).toBe(false);
    expect(scoringChanged(undefined, null)).toBe(false);
  });
});

const NOW = Date.parse("2026-12-20T12:00:00Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
let seq = 0;
const scan = (o: Partial<PulseScanListItem>): PulseScanListItem => ({
  id: `s${++seq}`, workspaceId: "w", clientId: null, clientName: null, projectName: "site", inputType: "URL",
  inputUrl: "https://example.com", inputGithubRepo: null, status: "COMPLETED", healthScore: 80, generatedProposalId: null,
  isShared: false, shareToken: null, createdAt: day(1), updatedAt: day(1), scoreVersion: "pulse-score-v4", ...o,
});

describe("a project over time", () => {
  it("shows no score and no fall when the newest scan could not open it", () => {
    const [p] = buildProjects([scan({ healthScore: 88, createdAt: day(9) }), scan({ healthScore: null, unread: "site", createdAt: day(1) })], NOW);
    expect(p).toMatchObject({ latestScore: null, unread: "site", change: null });
    expect(p.history.map((h) => h.score)).toEqual([88]);
    expect(p.attention.join(" ")).toMatch(/could not open it/);
    expect(p.attention.join(" ")).not.toMatch(/Fell|0\/100/);
  });

  it("keeps a real 0, and says it fell", () => {
    const [p] = buildProjects([scan({ healthScore: 30, createdAt: day(9) }), scan({ healthScore: 0, createdAt: day(1) })], NOW);
    expect(p.latestScore).toBe(0);
    expect(p.change?.by).toBe(-30);
  });

  it("calls a move between two sets of rules a change of rules, and marks where on the chart", () => {
    const [p] = buildProjects([scan({ healthScore: 91, scoreVersion: "pulse-score-v3", createdAt: day(9) }), scan({ healthScore: 70, createdAt: day(1) })], NOW);
    expect(p).toMatchObject({ latestScore: 70, change: null, scoringChanged: true });
    expect(p.history.map((h) => Boolean(h.newScoring))).toEqual([false, true]);
    expect(p.attention.join(" ")).not.toMatch(/Fell/);
  });

  it("gives the scan list no change across either", () => {
    const [a, b, c, d] = [
      scan({ healthScore: 60, scoreVersion: null, createdAt: day(9) }), scan({ healthScore: 70, createdAt: day(7) }),
      scan({ healthScore: null, unread: "site", createdAt: day(5) }), scan({ healthScore: 74, createdAt: day(3) }),
    ];
    const changes = scanChanges([a, b, c, d]);
    expect(changes.get(b.id)).toBeNull();
    // The scan between them that saw nothing is stepped over.
    expect(changes.get(d.id)).toBe(4);
  });
});
