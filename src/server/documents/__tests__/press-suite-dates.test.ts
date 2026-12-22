/** Due dates are calendar days in London, across the clocks changing (§430). */
import { describe, expect, it } from "vitest";

import { addDays, fmtDate } from "@/server/documents/press-suite/context";

describe("addDays", () => {
  it("lands on the right London day when the clocks go back in between", () => {
    // 00:30 BST on 20 October 2026 is 23:30 UTC on the 19th. Fourteen 24-hour blocks later is
    // 23:30 GMT on 2 November — a day early. Fourteen calendar days is 3 November.
    const issued = new Date("2026-10-19T23:30:00Z");
    expect(fmtDate(issued)).toBe("20 October 2026");
    expect(fmtDate(addDays(issued, 14))).toBe("3 November 2026");
  });

  it("lands on the right London day when the clocks go forward in between", () => {
    // 23:30 GMT on 20 March 2026; +14 days is 3 April, at 23:30 BST.
    const issued = new Date("2026-03-20T23:30:00Z");
    expect(fmtDate(addDays(issued, 14))).toBe("3 April 2026");
    expect(addDays(issued, 14).toISOString()).toBe("2026-04-03T22:30:00.000Z");
  });

  it("is plain day arithmetic when no change falls in between", () => {
    const issued = new Date("2026-06-01T09:00:00Z");
    expect(addDays(issued, 30).toISOString()).toBe("2026-07-01T09:00:00.000Z");
  });
});
