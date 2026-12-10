import { describe, expect, it } from "vitest";
import { EOL_NOTICE_DAYS, EOL_WARN_DAYS, daysUntil, eolInfo, eolStatusFor, findCycle } from "@/server/system/eol";

const NOW = new Date("2026-12-09T10:00:00Z");
const addDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString().slice(0, 10);

describe("eolStatusFor (the warning thresholds)", () => {
  it("is a warning within 90 days, a notice within 180, fine after", () => {
    expect(EOL_WARN_DAYS).toBe(90);
    expect(EOL_NOTICE_DAYS).toBe(180);
    expect(eolStatusFor(addDays(0), NOW).status).toBe("soon");
    expect(eolStatusFor(addDays(90), NOW).status).toBe("soon");
    expect(eolStatusFor(addDays(91), NOW).status).toBe("approaching");
    expect(eolStatusFor(addDays(180), NOW).status).toBe("approaching");
    expect(eolStatusFor(addDays(181), NOW).status).toBe("ok");
  });

  it("is ended once the date has passed", () => {
    expect(eolStatusFor(addDays(-1), NOW)).toMatchObject({ status: "ended" });
    expect(eolStatusFor(true, NOW).status).toBe("ended");
  });

  it("no date announced, or nothing readable", () => {
    expect(eolStatusFor(false, NOW).status).toBe("no-date");
    expect(eolStatusFor(undefined, NOW).status).toBe("unknown");
    expect(eolStatusFor("soon-ish", NOW).status).toBe("unknown");
  });

  it("counts the end date's own day as still supported", () => {
    expect(daysUntil("2026-12-09", NOW)).toBe(0);
    expect(daysUntil("2027-01-31", NOW)).toBe(53);
  });
});

describe("findCycle", () => {
  const cycles = [{ cycle: "26" }, { cycle: "24" }, { cycle: "22" }];
  it("matches by major, or by major.minor where the product numbers that way", () => {
    expect(findCycle(cycles, "v22.23.5")?.cycle).toBe("22");
    expect(findCycle([{ cycle: "17" }], "17.6 (Debian 17.6-1.pgdg120+1)")?.cycle).toBe("17");
    expect(findCycle([{ cycle: "3.22" }, { cycle: "3" }], "3.22.1")?.cycle).toBe("3.22");
    expect(findCycle(cycles, "20.1.0")).toBeNull();
  });
});

describe("eolInfo", () => {
  const nextjs = [
    { cycle: "16", eol: "2027-10-22", latest: "16.5.1", support: "2026-10-22" },
    { cycle: "15", eol: "2027-01-31", latest: "15.5.29", support: "2025-10-22" },
  ];

  it("describes the running line: its end date, days left, and the newest line", () => {
    expect(eolInfo("nextjs", "15.5.29", nextjs, NOW)).toMatchObject({
      cycle: "15",
      endsOn: "2027-01-31",
      status: "soon",
      daysLeft: 53,
      latestInCycle: "15.5.29",
      newestCycle: "16",
      error: null,
    });
  });

  it("says so when it couldn't check, or the line isn't listed", () => {
    expect(eolInfo("nodejs", "v22.1.0", null, NOW, "timed out")).toMatchObject({ status: "unknown", error: "timed out" });
    expect(eolInfo("nextjs", "12.0.0", nextjs, NOW).error).toMatch(/No nextjs line matches/);
  });
});
