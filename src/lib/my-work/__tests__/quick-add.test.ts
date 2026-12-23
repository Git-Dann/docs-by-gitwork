import { describe, expect, it } from "vitest";
import { addDays, parseQuickAdd, parseTime, weekdayOf } from "../quick-add";

// Thursday 10 December 2026.
const TODAY = "2026-12-10";
const LISTS = [
  { id: "l-hiring", name: "Hiring" },
  { id: "l-big", name: "Big Wedge" },
];
const q = (text: string) => parseQuickAdd(text, { today: TODAY, lists: LISTS });

describe("My work quick add (§282)", () => {
  it("knows today is a Thursday", () => {
    expect(weekdayOf(TODAY)).toBe(4);
    expect(addDays(TODAY, 22)).toBe("2027-01-01");
  });

  it("reads the example Dan was shown: day, time and list", () => {
    expect(q("Call Harry fri 3pm #Hiring")).toEqual({
      title: "Call Harry",
      dueDate: "2026-12-11",
      dueTime: "15:00",
      listId: "l-hiring",
    });
  });

  it("leaves plain text alone", () => {
    expect(q("Book the dentist")).toEqual({ title: "Book the dentist", dueDate: null, dueTime: null, listId: null });
  });

  it("reads today and tomorrow", () => {
    expect(q("Expenses today").dueDate).toBe(TODAY);
    expect(q("Expenses tod").dueDate).toBe(TODAY);
    expect(q("Expenses tomorrow").dueDate).toBe("2026-12-11");
    expect(q("Expenses tmrw").title).toBe("Expenses");
  });

  it("takes a weekday as the next one, and today's weekday as today", () => {
    expect(q("Standup thu").dueDate).toBe(TODAY);
    expect(q("Standup thursday").dueDate).toBe(TODAY);
    expect(q("Standup mon").dueDate).toBe("2026-12-14");
    expect(q("Standup on wed").dueDate).toBe("2026-12-16");
    expect(q("Standup on wed").title).toBe("Standup");
  });

  it("takes next week as the coming Monday", () => {
    expect(q("Plan Q1 next week").dueDate).toBe("2026-12-14");
    expect(q("Plan Q1 next week").title).toBe("Plan Q1");
  });

  it("reads a day and month either way round, rolling a passed date into next year", () => {
    expect(q("Renew domain 12 dec").dueDate).toBe("2026-12-12");
    expect(q("Renew domain dec 12").dueDate).toBe("2026-12-12");
    expect(q("Renew domain 3 march").dueDate).toBe("2027-03-03");
    expect(q("Renew domain 1 dec").dueDate).toBe("2027-12-01");
  });

  it("does not invent an impossible date", () => {
    expect(q("Pay 31 feb").dueDate).toBeNull();
    expect(q("Pay 31 feb").title).toBe("Pay 31 feb");
  });

  it("reads times, and a time on its own means today", () => {
    expect(parseTime("3pm")).toBe("15:00");
    expect(parseTime("12am")).toBe("00:00");
    expect(parseTime("12pm")).toBe("12:00");
    expect(parseTime("9:30am")).toBe("09:30");
    expect(parseTime("15:00")).toBe("15:00");
    expect(parseTime("25:00")).toBeNull();
    expect(parseTime("13pm")).toBeNull();
    expect(q("Interview at 11am")).toEqual({ title: "Interview", dueDate: TODAY, dueTime: "11:00", listId: null });
  });

  it("matches a list ignoring case and spaces, and leaves an unknown #word in the title", () => {
    expect(q("Course data #bigwedge").listId).toBe("l-big");
    expect(q("Course data #HIRING").listId).toBe("l-hiring");
    expect(q("Fix #42 crash")).toMatchObject({ title: "Fix #42 crash", listId: null });
  });

  it("reads a month only when the whole word names one", () => {
    expect(q("Send 3 marketing emails")).toMatchObject({ title: "Send 3 marketing emails", dueDate: null });
    expect(q("Book 2 decorators")).toMatchObject({ title: "Book 2 decorators", dueDate: null });
    expect(q("Pay rent 12 sept").dueDate).toMatch(/-09-12$/);
    expect(q("Pay rent 12 december").dueDate).toMatch(/-12-12$/);
  });

  it("never loses what was typed", () => {
    expect(q("tomorrow").title).toBe("tomorrow");
    expect(q("tomorrow").dueDate).toBe("2026-12-11");
  });
});
