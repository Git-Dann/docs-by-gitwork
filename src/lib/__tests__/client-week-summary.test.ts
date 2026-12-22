import { describe, expect, it } from "vitest";
import {
  MAX_SUMMARY_CHARS,
  MAX_TITLES,
  cleanWeekSummary,
  isSummaryTime,
  ukWeek,
  weekSummaryPrompt,
} from "../client-week-summary";

describe("4pm on a Friday in the UK (§395)", () => {
  it("is 16:00 UTC in winter and 15:00 UTC in summer", () => {
    // Fri 18 Dec 2026: GMT.
    expect(isSummaryTime(new Date("2026-12-18T16:00:00Z"))).toBe(true);
    expect(isSummaryTime(new Date("2026-12-18T16:30:00Z"))).toBe(true);
    expect(isSummaryTime(new Date("2026-12-18T15:00:00Z"))).toBe(false);
    // Fri 19 Jun 2026: BST.
    expect(isSummaryTime(new Date("2026-06-19T15:00:00Z"))).toBe(true);
    expect(isSummaryTime(new Date("2026-06-19T16:00:00Z"))).toBe(false);
  });

  it("is never another day", () => {
    expect(isSummaryTime(new Date("2026-12-17T16:00:00Z"))).toBe(false);
    expect(isSummaryTime(new Date("2026-12-19T16:00:00Z"))).toBe(false);
  });
});

describe("the UK working week", () => {
  it("starts at Monday midnight UK, keyed by the Monday's date", () => {
    expect(ukWeek(new Date("2026-12-18T16:00:00Z"))).toEqual({ start: new Date("2026-12-14T00:00:00Z"), key: "2026-12-14" });
    // In summer, Monday 00:00 BST is Sunday 23:00 UTC.
    expect(ukWeek(new Date("2026-06-19T15:00:00Z"))).toEqual({ start: new Date("2026-06-14T23:00:00Z"), key: "2026-06-15" });
  });

  it("treats Monday itself as the start, not the week before", () => {
    expect(ukWeek(new Date("2026-12-14T09:00:00Z")).key).toBe("2026-12-14");
  });
});

describe("the prompt", () => {
  it("sends titles only, tidied and capped", () => {
    const titles = Array.from({ length: MAX_TITLES + 5 }, (_, i) => `Task  ${i}\n`);
    const prompt = weekSummaryPrompt("Wedge", titles);
    expect(prompt).toContain("Client: Wedge");
    expect(prompt).toContain(`Finished this week (${MAX_TITLES + 5})`);
    expect(prompt).toContain("- Task 0");
    expect(prompt).not.toContain(`- Task ${MAX_TITLES}`);
    expect(prompt).toContain("(and 5 more)");
  });

  it("cuts a very long title", () => {
    const prompt = weekSummaryPrompt("Wedge", ["x".repeat(500)]);
    expect(prompt.length).toBeLessThan(200);
  });
});

describe("cleaning the reply", () => {
  it("makes one plain paragraph", () => {
    expect(cleanWeekSummary('"- Finished the search filters.\n- Fixed the login bug."')).toBe(
      "Finished the search filters. Fixed the login bug.",
    );
  });

  it("gives null for nothing usable", () => {
    expect(cleanWeekSummary("")).toBeNull();
    expect(cleanWeekSummary("   \n  ")).toBeNull();
    expect(cleanWeekSummary(null)).toBeNull();
  });

  it("stays short, cut at a sentence where it can be", () => {
    const long = `${"The team finished a lot of work on the course pages. ".repeat(20)}`;
    const out = cleanWeekSummary(long)!;
    expect(out.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(out.endsWith(".")).toBe(true);
  });
});
