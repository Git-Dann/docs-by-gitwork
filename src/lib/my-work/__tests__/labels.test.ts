import { describe, expect, it } from "vitest";
import { dayLabel, nextMonday, timeLabel } from "../labels";

describe("My work labels (§290)", () => {
  it("names nearby days and formats the rest", () => {
    expect(dayLabel("2026-12-10", "2026-12-10")).toBe("Today");
    expect(dayLabel("2026-12-11", "2026-12-10")).toBe("Tomorrow");
    expect(dayLabel("2026-12-09", "2026-12-10")).toBe("Yesterday");
    expect(dayLabel("2026-12-18", "2026-12-10")).toBe("Fri 18 Dec");
  });

  it("says a time the way people do", () => {
    expect(timeLabel("15:00")).toBe("3pm");
    expect(timeLabel("09:30")).toBe("9:30am");
    expect(timeLabel("00:00")).toBe("12am");
    expect(timeLabel("12:05")).toBe("12:05pm");
  });

  it("puts next week on the coming Monday", () => {
    expect(nextMonday("2026-12-10")).toBe("2026-12-14"); // Thursday
    expect(nextMonday("2026-12-14")).toBe("2026-12-21"); // a Monday goes a week on
    expect(nextMonday("2026-12-13")).toBe("2026-12-14"); // Sunday
  });
});
