import { describe, expect, it } from "vitest";
import { splitCalendarPicker } from "@/lib/backstage/calendar-picker";

const m = (id: string, isEmployee: boolean, isSelf = false) => ({ id, isEmployee, isSelf });

describe("the Calendars picker's groups (§405)", () => {
  it("employees first, developers and contractors apart, in the order they came", () => {
    const out = splitCalendarPicker([m("abdullah", false), m("dan", true, true), m("harry", true), m("hamza", false)]);
    expect(out.grouped).toBe(true);
    expect(out.employees.map((x) => x.id)).toEqual(["dan", "harry"]);
    expect(out.others.map((x) => x.id)).toEqual(["abdullah", "hamza"]);
  });

  it("you are always in the main list, whatever your Staff record says", () => {
    const out = splitCalendarPicker([m("me", false, true), m("harry", true)]);
    expect(out.employees.map((x) => x.id)).toEqual(["me", "harry"]);
    expect(out.others).toEqual([]);
  });

  it("one plain list when nobody is marked an employee", () => {
    const out = splitCalendarPicker([m("a", false), m("b", false, true)]);
    expect(out).toEqual({ grouped: false, employees: [m("a", false), m("b", false, true)], others: [] });
  });
});
