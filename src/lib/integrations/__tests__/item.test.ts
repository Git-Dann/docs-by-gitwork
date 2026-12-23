import { describe, expect, it } from "vitest";
import { day, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text } from "../item";
import { PROVIDERS, runsOnSchedule, usesConnectLink } from "../providers";

describe("statusFromName", () => {
  it.each([
    ["To Do", "TODO"],
    ["Not started", "TODO"],
    ["Incomplete", "TODO"],
    ["Up next", "TODO"],
    ["", "TODO"],
    ["Zebra", "TODO"],
    ["In progress", "DOING"],
    ["Doing 🔨", "DOING"],
    ["in-development", "DOING"],
    ["Code Review", "IN_REVIEW"],
    ["Ready for QA", "IN_REVIEW"],
    ["Done", "DONE"],
    ["Shipped 🚀", "DONE"],
    ["Cancelled", "DONE"],
    ["Won't do", "DONE"],
    ["Icebox", "BACKLOG"],
    ["Ideas", "BACKLOG"],
  ])("%s → %s", (name, status) => expect(statusFromName(name)).toBe(status));
  it("takes anything", () => expect([null, 4, {}, []].map(statusFromName)).toEqual(["TODO", "TODO", "TODO", "TODO"]));
});

describe("day", () => {
  it.each([
    ["2026-12-24", "2026-12-24"],
    ["2026-12-24T23:30:00Z", "2026-12-24"],
    ["24/12/2026", "2026-12-24"],
    ["1.2.2027", "2027-02-01"],
    [1798070400000, "2026-12-24"],
    ["1798070400000", "2026-12-24"],
    ["2026-02-31", null],
    ["31/02/2026", null],
    ["next Friday", null],
    ["2026", null],
    [42, null],
    [null, null],
  ])("%s → %s", (v, out) => expect(day(v)).toBe(out));
});

it("reads hostile values safely", () => {
  expect(prop({}, "constructor")).toBeUndefined();
  expect(prop([1], "length")).toBeUndefined();
  expect(text("  a  ")).toBe("a");
  expect(text("   ")).toBeNull();
  expect(httpUrl("javascript:alert(1)")).toBeNull();
  expect(httpUrl("https://a.test/x")).toBe("https://a.test/x");
  expect(moment("nonsense")).toBeNull();
  expect(moment("")).toBeNull();
  expect(priorityFromName("P1")).toBe("HIGH");
  expect(priorityFromName("highlight colour")).toBe("MEDIUM");
  const f = itemFields({ title: "x".repeat(900), fallbackTitle: "f", description: "y".repeat(90_000), status: "TODO", priority: "LOW", dueDate: null });
  expect([String(f.title).length, String(f.description).length]).toEqual([500, 50_000]);
});

describe("providers", () => {
  it("each has what its kind needs", () => {
    for (const p of PROVIDERS) {
      expect(p.fields.length > 0, p.id).toBe(p.auth === "key" || p.auth === "feed");
      if (p.auth === "key") expect(p.fields.every((f) => f.secret) && p.steps.length > 0 && p.helpUrl?.startsWith("https://"), p.id).toBe(true);
      if (p.auth !== "collect") expect(p.revoke, p.id).toBeTruthy();
    }
  });
  it("only the AI collector and a push address skip the schedule and the client link", () => {
    expect(PROVIDERS.filter((p) => !runsOnSchedule(p.id)).map((p) => p.id)).toEqual(["PUSH", "AI"]);
    expect(PROVIDERS.filter((p) => !usesConnectLink(p.id)).map((p) => p.id)).toEqual(["PUSH", "AI"]);
  });
});
