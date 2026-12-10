import { describe, expect, it } from "vitest";
import { nextOccurrence } from "../repeat";

// Thursday 10 December 2026.
const TODAY = "2026-12-10";

describe("repeating to-dos (§282)", () => {
  it("a daily one ticked on its day comes back tomorrow", () => {
    expect(nextOccurrence(TODAY, "DAILY", TODAY)).toBe("2026-12-11");
  });

  it("a late one comes back once, after today, not as a pile of overdue copies", () => {
    expect(nextOccurrence("2026-12-07", "DAILY", TODAY)).toBe("2026-12-11");
    expect(nextOccurrence("2026-12-07", "WEEKLY", TODAY)).toBe("2026-12-14");
  });

  it("one ticked off early keeps its own rhythm", () => {
    expect(nextOccurrence("2026-12-14", "WEEKLY", TODAY)).toBe("2026-12-21");
  });

  it("weekdays skip the weekend", () => {
    expect(nextOccurrence("2026-12-11", "WEEKDAYS", "2026-12-11")).toBe("2026-12-14");
    expect(nextOccurrence(TODAY, "WEEKDAYS", TODAY)).toBe("2026-12-11");
  });

  it("monthly keeps the day, and the 31st lands on each month's last day", () => {
    expect(nextOccurrence("2026-12-10", "MONTHLY", TODAY)).toBe("2027-01-10");
    expect(nextOccurrence("2027-01-31", "MONTHLY", "2027-01-31")).toBe("2027-02-28");
    expect(nextOccurrence("2027-01-31", "MONTHLY", "2027-03-01")).toBe("2027-03-31");
  });
});
