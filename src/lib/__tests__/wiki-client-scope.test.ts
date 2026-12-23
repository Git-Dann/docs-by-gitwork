import { describe, expect, it } from "vitest";
import { scopeWikiForClient } from "../wiki-client-scope";
import { clientVisibleSections } from "../wiki-client-visibility";

type Wiki = Parameters<typeof scopeWikiForClient>[0];

/** A wiki with something in every section. `off` names the ones switched off but still filled in. */
function full(off: string[] = []): Wiki {
  const on = (s: string) => !off.includes(s);
  return {
    clientName: "Acme", clientSlug: "acme",
    shareToken: "WHOLE-TOKEN", pageShares: { changelog: "CHANGELOG-TOKEN", costs: "COSTS-TOKEN" },
    hiddenSections: on("runbook") ? [] : ["runbook"],
    pages: [{ type: "RUNBOOK", content: "runbook-text" }, { type: "API_DOCS", content: "api-text" }, { type: "CUSTOM", content: "custom-text" }],
    changelog: [{ id: "changelog-entry" }],
    courseRequests: [], intakeEnabled: on("intake"), intakeItems: [{ id: "intake-item" }], blockers: [],
    timeline: { blocks: [{ id: "timeline-block" }], milestones: [], unassigned: [] },
    contact: { name: "contact-name", email: null, phone: null },
    standups: { today: { workDate: "2026-12-23", devs: [{ name: "standup-dev" }] }, history: [] },
    monitors: { enabled: on("monitors"), monitors: [{ id: "monitor-1", enabled: true, environment: "PRODUCTION" }], incidents: [] },
    documents: { enabled: on("documents"), documents: [{ id: "document-1" }] },
    drive: { enabled: true, linked: true, reader: null },
    launchpad: { enabled: on("launchpad"), assigned: true, completeness: { needed: 1, outstanding: 1 }, items: ["launchpad-answer"] },
    insights: { enabled: on("insights"), boards: [{ id: "insight-1" }] },
    costs: { enabled: on("costs"), currency: "GBP", headlineUsers: 50, items: [{ id: "cost-1" }], notes: "cost-notes", updatedAt: null },
    estimates: { enabled: false, estimates: [{ id: "estimate-1" }] },
    comparisons: { enabled: false, comparisons: [] }, freePages: { enabled: on("pages"), pages: [{ id: "free-page" }] },
    board: { enabled: false, lanes: [], releases: [], areas: [], keyDates: [] },
    roundupEnabled: true, deliveryEnabled: true, teamEnabled: true, team: [], productTeam: [{ name: "Sam" }],
    updates: { enabled: on("updates"), published: 1, latest: { subject: "update-subject" } },
    support: { enabled: on("support"), linked: true, current: { tickets: "support-figures" }, previous: null, daysAllowance: 1, daysUsed: 1 },
    metrics: { enabled: on("metrics"), source: "api", metrics: [{ key: "metric-1" }], historyPeriods: [] },
    meetings: { enabled: on("meetings"), meetings: [{ id: "meeting-1" }] },
    clientPlatforms: { enabled: on("platforms"), platforms: [{ id: "platform-1" }] },
    codeHandover: { enabled: on("code-handover"), modules: [{ id: "code-1" }] },
    designSystem: null,
  } as unknown as Wiki;
}

describe("scopeWikiForClient", () => {
  it("changes nothing a client sees on the whole wiki, only what they don't", () => {
    const wiki = full();
    const out = scopeWikiForClient(wiki, null);
    expect(clientVisibleSections(out)).toEqual(clientVisibleSections(wiki));
    expect(out).toMatchObject({ costs: wiki.costs, meetings: wiki.meetings, timeline: wiki.timeline, launchpad: wiki.launchpad, shareToken: "WHOLE-TOKEN" });
  });

  it("empties a section that is switched off, and stays the same list", () => {
    const off = ["runbook", "monitors", "documents", "launchpad", "insights", "costs", "pages", "updates", "support", "metrics", "meetings", "platforms", "code-handover", "intake"];
    const wiki = full(off);
    const out = scopeWikiForClient(wiki, null);
    const json = JSON.stringify(out);
    for (const leaked of ["runbook-text", "custom-text", "monitor-1", "document-1", "launchpad-answer", "insight-1", "cost-1", "cost-notes", "estimate-1", "free-page", "update-subject", "support-figures", "metric-1", "meeting-1", "platform-1", "code-1", "intake-item"]) {
      expect(json, leaked).not.toContain(leaked);
    }
    expect(json).toContain("api-text");
    expect(clientVisibleSections(out)).toEqual(clientVisibleSections(wiki));
  });

  it("never sends the links to the wiki's other pages", () => {
    expect(JSON.stringify(scopeWikiForClient(full(), null))).not.toMatch(/CHANGELOG-TOKEN|COSTS-TOKEN/);
  });

  it("sends a one-page link that page, and no way to the rest", () => {
    const out = scopeWikiForClient(full(), "changelog");
    const json = JSON.stringify(out);
    expect(json).toContain("changelog-entry");
    expect(json).not.toMatch(/TOKEN|runbook-text|api-text|timeline-block|contact-name|standup-dev|cost-1|meeting-1|launchpad-answer|document-1|intake-item|metric-1|code-1/);
  });

  it("gives each one-page link its own page's data", () => {
    const has: Record<string, string> = { runbook: "runbook-text", costs: "cost-1", meetings: "meeting-1", documents: "document-1", delivery: "timeline-block", timeline: "timeline-block", roundup: "timeline-block", intake: "intake-item", metrics: "metric-1", "code-handover": "code-1", platforms: "platform-1", launchpad: "launchpad-answer", support: "support-figures", insights: "insight-1", monitors: "monitor-1" };
    for (const [section, text] of Object.entries(has)) {
      expect(JSON.stringify(scopeWikiForClient(full(), section)), section).toContain(text);
    }
  });
});
