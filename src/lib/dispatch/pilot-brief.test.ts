import { describe, expect, it } from "vitest";
import { deliveryDates, summariseBrief, type BriefCandidate } from "./pilot-brief";

const sample: BriefCandidate = {
  id: "s1", sourceId: "m1", source: "meeting", decision: true,
  date: "2026-01-01", revision: "2026-01-01T12:00:00Z", text: "A retest is required before release.",
  title: "Review", href: "/app/portal/sample?meeting=m1",
};

describe("Memory Mac client overview", () => {
  it("rolls the due-date windows over New Year", () => {
    const dates = deliveryDates(new Date("2026-12-31T22:20:00Z"));
    expect(dates.next.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(dates.afterNext.toISOString()).toBe("2027-02-01T00:00:00.000Z");
    expect(dates.last7.getTime() - dates.last14.getTime()).toBe(7 * 86400000);
  });

  it("reads the UK business date after midnight in summer", () => {
    const dates = deliveryDates(new Date("2026-06-30T23:20:00Z"));
    expect(dates.today.toISOString()).toBe("2026-07-01T00:00:00.000Z");
    expect(dates.month.toISOString()).toBe("2026-07-01T00:00:00.000Z");
  });

  it("retains the newest source for a repeated decision without leaking record fields", () => {
    const data = summariseBrief([sample, {
      ...sample, id: "s2", text: "A retest is required before release.", title: "Later review",
      revision: "2026-01-01T14:00:00Z",
    }]);
    expect(data.meetings).toBe(1);
    expect(data.lines).toHaveLength(1);
    expect(data.lines[0].title).toBe("Later review");
    expect(data.lines[0]).not.toHaveProperty("id");
    expect(data.lines[0]).not.toHaveProperty("sourceId");
  });

  it("keeps different kinds of evidence when many decisions compete for space", () => {
    const rows: BriefCandidate[] = Array.from({length: 10}, (_, i) => ({...sample, text: "Decision " + i}));
    const data = summariseBrief([...rows,
      { ...sample, decision: false, text: "Awaiting a review." },
      { ...sample, sourceId: "r1", source: "request", decision: false,
        text: "The team will send the plans.", href: "/app/portal/sample/wiki" },
      { ...sample, decision: false, text: "The prototype is in two languages." },
    ]);
    expect(data.lines).toHaveLength(6);
    expect(data.requests).toBe(1);
    expect(data.lines.slice(0, 4).map(x => x.kind)).toEqual(["decision", "check", "commitment", "fact"]);
    expect(data.lines[2].text).toBe("The team will send the plans.");
  });

  it("does not mistake a resolved blocker or a denial for a commitment", () => {
    const data = summariseBrief(["The login is no longer blocked.", "We never agreed to share this."].map(
      text => ({ ...sample, text, decision: false }),
    ));
    expect(data.lines.map(x => x.kind)).toEqual(["fact", "fact"]);
  });

  it("does not imply there is an outstanding decision when no rows are available", () => {
    expect(summariseBrief([])).toEqual({ lines: [], meetings: 0, requests: 0 });
  });
});
