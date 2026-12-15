import { describe, expect, it } from "vitest";
import {
  allClearLine,
  careItems,
  docItems,
  foremanItems,
  groupHeadline,
  leadItems,
  monitorItems,
  rankItems,
  slackItems,
  type NeedsYouItem,
} from "@/lib/needs-you";

const NOW = new Date("2026-11-20T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function item(over: Partial<NeedsYouItem>): NeedsYouItem {
  return {
    id: "x",
    source: "docs",
    severity: "info",
    title: "t",
    detail: "",
    clientName: null,
    href: "/app",
    action: "Open",
    since: null,
    fingerprint: "1",
    why: "because",
    actions: [],
    hold: null,
    ...over,
  };
}

describe("monitorItems", () => {
  const base = { clientId: "c-wedge", clientName: "Wedge", clientSlug: "wedge", monitorId: "m1", name: "API", production: true, downSince: hoursAgo(1), error: "503" };

  it("makes production down critical and leaves up/slow/pending out", () => {
    const out = monitorItems(
      [
        { ...base, state: "down" },
        { ...base, monitorId: "m2", state: "up" },
        { ...base, monitorId: "m3", state: "slow" },
        { ...base, monitorId: "m4", state: "pending" },
      ],
      NOW,
    );
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("critical");
    expect(out[0].detail).toContain("503");
  });

  it("never makes non-production down critical", () => {
    const [i] = monitorItems([{ ...base, state: "down", production: false }], NOW);
    expect(i.severity).toBe("warn");
    expect(i.detail).toContain("Not production");
  });

  it("says a stale monitor can't be trusted rather than repeating its last result", () => {
    const [i] = monitorItems([{ ...base, state: "stale" }], NOW);
    expect(i.title).toMatch(/isn't being checked/);
  });
});

describe("careItems", () => {
  it("waits 24h before an item, and turns red at 72h", () => {
    const rows = [
      { supportClientId: "a", clientName: "A", awaiting: 2, oldestAwaitingAt: hoursAgo(5) },
      { supportClientId: "b", clientName: "B", awaiting: 1, oldestAwaitingAt: hoursAgo(30) },
      { supportClientId: "c", clientName: "C", awaiting: 4, oldestAwaitingAt: hoursAgo(80) },
    ];
    const out = careItems(rows, NOW);
    expect(out.map((i) => [i.clientName, i.severity])).toEqual([
      ["B", "warn"],
      ["C", "critical"],
    ]);
    expect(out[0].href).toBe("/app/care?client=b");
  });
});

describe("docItems", () => {
  it("nudges a document read with no decision, or never opened, after five days only", () => {
    const out = docItems(
      [
        { id: "1", title: "SOW", clientName: null, sharedAt: hoursAgo(24 * 10), firstViewedAt: hoursAgo(24 * 6) },
        { id: "2", title: "Proposal", clientName: null, sharedAt: hoursAgo(24 * 6), firstViewedAt: null },
        { id: "3", title: "Fresh", clientName: null, sharedAt: hoursAgo(24 * 2), firstViewedAt: null },
      ],
      NOW,
    );
    expect(out.map((i) => i.title)).toEqual(["SOW: read, no decision", "Proposal: never opened"]);
  });
});

describe("foremanItems", () => {
  it("leaves blind spots and information out", () => {
    const f = { key: "k", subjectLabel: "Wedge", headline: "h", evidence: ["e"], metric: 3 };
    const out = foremanItems([
      { ...f, key: "a", severity: "warn", category: "project" },
      { ...f, key: "b", severity: "warn", category: "blindspot" },
      { ...f, key: "c", severity: "info", category: "project" },
    ]);
    expect(out.map((i) => i.id)).toEqual(["foreman:a"]);
  });
});

describe("rankItems", () => {
  it("puts critical first, outages ahead of other critical items, then the longest-standing", () => {
    const out = rankItems([
      item({ id: "info", severity: "info" }),
      item({ id: "care-crit", source: "care", severity: "critical", since: hoursAgo(100) }),
      item({ id: "mon-crit", source: "monitors", severity: "critical", since: hoursAgo(1) }),
      item({ id: "warn-new", severity: "warn", since: hoursAgo(1) }),
      item({ id: "warn-old", severity: "warn", since: hoursAgo(50) }),
    ]);
    expect(out.map((i) => i.id)).toEqual(["mon-crit", "care-crit", "warn-old", "warn-new", "info"]);
  });
});

describe("allClearLine", () => {
  it("names what was checked, so all clear is never claimed for an unread source", () => {
    expect(allClearLine(["monitors", "care", "requests"])).toBe("Nothing needs you. Checked Monitors, Care and Requests.");
  });
});

describe("dispatchItems (§305)", () => {
  it("is one item for every open review, nothing when there are none, and comes back when another arrives", async () => {
    const { dispatchItems } = await import("../needs-you");
    expect(dispatchItems({ open: 0, noAnswer: 0, lowConfidence: 0, oldestAt: null })).toEqual([]);
    const [one] = dispatchItems({ open: 3, noAnswer: 1, lowConfidence: 2, oldestAt: "2026-12-01T00:00:00.000Z" });
    expect(one).toMatchObject({ id: "dispatch:reviews", source: "dispatch", href: "/app/dispatch/tuning", title: "3 Dispatch answers to review", since: "2026-12-01T00:00:00.000Z" });
    expect(one.detail).toBe("Includes 1 it couldn't answer and 2 it wasn't sure of");
    expect(dispatchItems({ open: 4, noAnswer: 0, lowConfidence: 0, oldestAt: null })[0].fingerprint).not.toBe(one.fingerprint);
    // One resolved and one new: the same count, but it comes back from a snooze.
    const before = dispatchItems({ open: 2, noAnswer: 0, lowConfidence: 0, oldestAt: null, newestAt: "2026-12-01T00:00:00.000Z" })[0];
    const after = dispatchItems({ open: 2, noAnswer: 0, lowConfidence: 0, oldestAt: null, newestAt: "2026-12-02T00:00:00.000Z" })[0];
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });
});

describe("dispatchItems: failing test questions (§364)", () => {
  it("adds one item for test questions failing on what's live, beside the reviews", async () => {
    const { dispatchItems } = await import("../needs-you");
    expect(dispatchItems({ open: 0, noAnswer: 0, lowConfidence: 0, oldestAt: null, failingTests: 0 })).toEqual([]);
    const items = dispatchItems({ open: 2, noAnswer: 0, lowConfidence: 0, oldestAt: "2026-12-01T00:00:00Z", failingTests: 3, testsRanAt: "2026-12-15T02:40:00Z" });
    expect(items.map((i) => i.id)).toEqual(["dispatch:reviews", "dispatch:tests"]);
    const tests = items[1];
    expect(tests.title).toBe("3 Dispatch test questions are failing");
    expect(tests.href).toBe("/app/dispatch/tuning?view=tests");
    expect(tests.fingerprint).toBe("tests:3:2026-12-15T02:40:00Z");
  });
});

describe("the Desk's lists, folded in (§365)", () => {
  it("an unanswered Slack mention is an item that opens Slack", () => {
    const [m] = slackItems(
      [{ id: "fairway:1765.1", author: "Priya", text: "Can you confirm the date?", ts: hoursAgo(3), clientName: "Fairway", link: "https://app.slack.com/client/T/C" }],
      NOW,
    );
    expect(m).toMatchObject({
      id: "slack:fairway:1765.1",
      source: "slack",
      severity: "info",
      title: "Priya mentioned you",
      detail: "Can you confirm the date?",
      clientName: "Fairway",
      href: "https://app.slack.com/client/T/C",
      action: "Reply in Slack",
    });
    expect(m.why).toContain("3h ago");
  });

  it("a long mention is cut, and one without a link still opens somewhere", () => {
    const [m] = slackItems([{ id: "a:1", author: "Sam", text: "x".repeat(400), ts: hoursAgo(1), clientName: "A", link: null }], NOW);
    expect(m.detail.length).toBe(160);
    expect(m.href).toBe("/app");
    expect(m.action).toBe("Open");
  });

  it("a lead follow-up shows once it's due, and warns once it's overdue", () => {
    const rows = [
      { id: "l1", title: "Send the estimate", dueAt: hoursAgo(50), leadName: "Cadenza", leadSlug: "cadenza", stageLabel: "Proposal" },
      { id: "l2", title: "Call back", dueAt: hoursAgo(1), leadName: "Brightwell", leadSlug: "brightwell", stageLabel: null },
      { id: "l3", title: "Later", dueAt: hoursAgo(-48), leadName: "X", leadSlug: "x", stageLabel: null },
      { id: "l4", title: "Undated", dueAt: null, leadName: "Y", leadSlug: "y", stageLabel: null },
    ];
    const items = leadItems(rows, NOW);
    expect(items.map((i) => i.id)).toEqual(["leads:l1", "leads:l2"]);
    expect(items[0]).toMatchObject({ severity: "warn", detail: "Cadenza · Proposal", href: "/app/portal/cadenza", fingerprint: "2" });
    expect(items[0].why).toBe("A follow-up you own, 2 days overdue");
    expect(items[1]).toMatchObject({ severity: "info", why: "A follow-up you own, due today", fingerprint: "0" });
  });

  it("both have a headline", () => {
    expect(groupHeadline("slack", 2)).toBe("2 Slack mentions to answer");
    expect(groupHeadline("leads", 1)).toBe("1 lead follow-up due");
  });
});
