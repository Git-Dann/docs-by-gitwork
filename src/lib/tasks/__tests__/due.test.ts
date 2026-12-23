import { describe, expect, it } from "vitest";
import { isPastDue } from "../due";

describe("isPastDue", () => {
  const now = new Date(2026, 11, 23, 9, 30);
  it("is not overdue on the day it's due", () => {
    expect(isPastDue("2026-12-23T00:00:00.000Z", now)).toBe(false);
    expect(isPastDue("2026-12-22T00:00:00.000Z", now)).toBe(true);
    expect(isPastDue("2026-12-24T00:00:00.000Z", now)).toBe(false);
    expect(isPastDue(null, now)).toBe(false);
  });
});
