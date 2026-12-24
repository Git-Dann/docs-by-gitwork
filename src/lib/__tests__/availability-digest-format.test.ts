import { describe, expect, it } from "vitest";
import { isNonWorkingDay } from "@/server/backstage-holidays";
import {
  dailyLine,
  dayLabel,
  formatAvailabilityDigest,
  rangeLabel,
  weeklyLine,
  type DigestLeave,
} from "../availability-digest-format";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

function leave(over: Partial<DigestLeave> = {}): DigestLeave {
  return {
    personId: over.name ?? "dan",
    name: "Dan Lindsay",
    startDate: d("2026-11-11"),
    endDate: d("2026-11-11"),
    halfDayStart: false,
    halfDayEnd: false,
    ...over,
  };
}

const MONDAY = d("2026-11-09");

describe("dates", () => {
  it("writes a single day once, never as a range", () => {
    expect(rangeLabel(d("2026-11-11"), d("2026-11-11"))).toBe("Wed 11 Nov");
  });
  it("does not repeat a shared month", () => {
    expect(rangeLabel(d("2026-11-09"), d("2026-11-13"))).toBe("Mon 9 – Fri 13 Nov");
  });
  it("names both months when the range crosses one", () => {
    expect(rangeLabel(d("2026-10-30"), d("2026-11-03"))).toBe("Fri 30 Oct – Tue 3 Nov");
  });
  it("adds the year only when it differs from the post's", () => {
    expect(dayLabel(d("2027-01-04"), d("2026-12-28"))).toBe("Mon 4 Jan 2027");
    expect(dayLabel(d("2026-12-31"), d("2026-12-28"))).toBe("Thu 31 Dec");
  });
});

describe("weekly lines", () => {
  it("a half day reads as one day and says ½ day (the 11 Nov post)", () => {
    const line = weeklyLine(leave({ halfDayStart: true }), MONDAY);
    expect(line).toBe("• *Dan Lindsay* — Wed 11 Nov · ½ day");
    expect(line).not.toContain("–");
    expect(line).not.toContain("back");
  });

  it("a half day flagged on its end reads the same", () => {
    expect(weeklyLine(leave({ halfDayEnd: true }), MONDAY)).toContain("½ day");
  });

  it("a whole single day says when they're back, and no ½", () => {
    const line = weeklyLine(leave({}), MONDAY);
    expect(line).toBe("• *Dan Lindsay* — Wed 11 Nov · back Thu 12 Nov");
  });

  it("a longer booking names its half days and the return day", () => {
    const line = weeklyLine(
      leave({ startDate: d("2026-11-09"), endDate: d("2026-11-13"), halfDayEnd: true }),
      MONDAY,
    );
    expect(line).toBe("• *Dan Lindsay* — Mon 9 – Fri 13 Nov · ½ day on Fri 13 Nov · back Mon 16 Nov");
  });
});

describe("daily lines", () => {
  it("a half day today", () => {
    expect(dailyLine(leave({ halfDayStart: true }), d("2026-11-11"))).toBe("• *Dan Lindsay* — ½ day");
  });

  it("the last day of a booking", () => {
    const l = leave({ startDate: d("2026-10-26"), endDate: d("2026-10-27") });
    expect(dailyLine(l, d("2026-10-27"))).toBe("• *Dan Lindsay* — last day, back Wed 28 Oct");
  });

  it("mid-booking counts working days left, skipping the weekend", () => {
    const l = leave({ startDate: d("2026-11-12"), endDate: d("2026-11-17") });
    expect(dailyLine(l, d("2026-11-13"))).toBe(
      "• *Dan Lindsay* — until Tue 17 Nov · back Wed 18 Nov · 3 working days left",
    );
  });

  it("flags a half day that falls today inside a longer booking", () => {
    const l = leave({ startDate: d("2026-11-12"), endDate: d("2026-11-13"), halfDayStart: true });
    expect(dailyLine(l, d("2026-11-12"))).toContain("½ day today");
  });
});

describe("the whole post", () => {
  it("⚠️ never says what kind of leave it is, for anyone", () => {
    const rows = ["ANNUAL", "SICK", "UNPAID", "OTHER"].map((type) => ({ ...leave({ name: "Sam" }), type }));
    for (const mode of ["weekly", "daily"] as const) {
      const posts = rows.map((r) => formatAvailabilityDigest([r], mode, d("2026-11-11")));
      expect(new Set(posts).size).toBe(1);
      expect(posts[0]).not.toMatch(/holiday|sick|unpaid/i);
    }
  });

  it("says nothing when nobody is off", () => {
    expect(formatAvailabilityDigest([], "weekly", MONDAY)).toBeNull();
  });

  it("weekly: the working week, where it comes from, and the half day", () => {
    const text = formatAvailabilityDigest([leave({ halfDayStart: true })], "weekly", MONDAY)!;
    expect(text.split("\n")[0]).toBe("*Who's off this week · Mon 9 – Fri 13 Nov*");
    expect(text).toContain("Wed 11 Nov · ½ day");
    expect(text).toContain("approved leave in Foundry Backstage");
    expect(text).toContain("1 person off this week");
    expect(text).not.toContain("11 Nov–11 Nov");
  });

  it("daily: today's date in the heading", () => {
    const text = formatAvailabilityDigest([leave({ halfDayStart: true })], "daily", d("2026-11-11"))!;
    expect(text.split("\n")[0]).toBe("*Who's off today · Wed 11 Nov*");
    expect(text).toContain("1 person off today");
  });

  it("counts people, not bookings", () => {
    const text = formatAvailabilityDigest(
      [leave(), leave({ startDate: d("2026-11-13"), endDate: d("2026-11-13") }), leave({ name: "Shahab Rasheed" })],
      "weekly",
      MONDAY,
    )!;
    expect(text).toContain("2 people off this week");
  });
});

describe("names are escaped for Slack mrkdwn (§430)", () => {
  it("a name can't ping the channel", () => {
    const ref = d("2026-11-11");
    const l = leave({ name: "<!channel>", startDate: ref, endDate: ref });
    expect(weeklyLine(l, ref)).toContain("*&lt;!channel&gt;*");
    expect(dailyLine(l, ref)).toContain("*&lt;!channel&gt;*");
  });
});

describe("bank holidays", () => {
  const gb = (day: Date) => isNonWorkingDay(day, "GB");

  it("nobody is back on Christmas Day, Boxing Day's substitute or New Year's Day", () => {
    const xmas = leave({ startDate: d("2026-12-21"), endDate: d("2026-12-24") });
    expect(dailyLine(xmas, d("2026-12-24"), gb)).toContain("last day, back Tue 29 Dec");
    expect(weeklyLine(xmas, d("2026-12-21"), gb)).toContain("back Tue 29 Dec");
    const newYear = leave({ startDate: d("2026-12-29"), endDate: d("2026-12-31") });
    expect(dailyLine(newYear, d("2026-12-31"), gb)).toContain("back Mon 4 Jan 2027");
  });

  it("bank holidays aren't counted as working days left", () => {
    const l = leave({ startDate: d("2026-12-21"), endDate: d("2026-12-31") });
    expect(dailyLine(l, d("2026-12-24"), gb)).toContain("4 working days left");
  });

  it("the whole post uses the same calendar", () => {
    const l = leave({ startDate: d("2026-12-21"), endDate: d("2026-12-24") });
    expect(formatAvailabilityDigest([l], "daily", d("2026-12-24"), gb)).toContain("back Tue 29 Dec");
  });
});

describe("bookings with no working day between them", () => {
  const gb = (day: Date) => isNonWorkingDay(day, "GB");
  const eve = leave({ startDate: d("2026-12-24"), endDate: d("2026-12-24") });
  const newYear = leave({ startDate: d("2026-12-29"), endDate: d("2026-12-31") });
  const post = (rows: DigestLeave[], mode: "daily" | "weekly", day: string) => formatAvailabilityDigest(rows, mode, d(day), gb);

  it("are one break: off on Christmas Eve, back on 4 January (the 24 Dec 2026 post)", () => {
    const text = post([newYear, eve], "daily", "2026-12-24")!;
    expect(text).toContain("• *Dan Lindsay* — until Thu 31 Dec · back Mon 4 Jan 2027 · 4 working days left");
    expect(text).not.toContain("last day");
    expect(text).toContain("1 person off today");
    expect(post([eve, newYear], "weekly", "2026-12-21")).toContain("Thu 24 – Thu 31 Dec · back Mon 4 Jan 2027");
    expect(post([newYear], "weekly", "2026-12-29")).toContain("Tue 29 – Thu 31 Dec · back Mon 4 Jan 2027");
  });

  it("stay apart when there's a working day between them, and a later one isn't listed yet", () => {
    const later = leave({ startDate: d("2026-12-30"), endDate: d("2026-12-31") });
    const text = post([eve, later], "daily", "2026-12-24")!;
    expect(text).toContain("last day, back Tue 29 Dec");
    expect(text).not.toContain("31 Dec");
    expect(post([later], "daily", "2026-12-24")).toBeNull();
  });

  it("stay apart at a half day, which is a day they're in", () => {
    const half = leave({ startDate: d("2026-12-29"), endDate: d("2026-12-29"), halfDayEnd: true });
    expect(post([eve, half], "daily", "2026-12-24")).toContain("last day, back Tue 29 Dec");
    expect(post([eve, { ...newYear, halfDayStart: true }], "daily", "2026-12-24")).toContain("back Tue 29 Dec");
  });

  it("are never joined across two people, even with the same name", () => {
    const text = post([eve, { ...newYear, personId: "another-dan" }], "daily", "2026-12-24")!;
    expect(text).toContain("last day, back Tue 29 Dec");
  });

  it("one inside another doesn't shorten it, and the rows passed in aren't changed", () => {
    const long = leave({ startDate: d("2026-12-21"), endDate: d("2026-12-31") });
    expect(post([long, eve], "daily", "2026-12-24")).toContain("until Thu 31 Dec");
    expect(eve.endDate).toEqual(d("2026-12-24"));
  });
});
