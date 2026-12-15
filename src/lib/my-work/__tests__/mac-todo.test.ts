import { describe, expect, it } from "vitest";
import {
  EMPTY_ROW,
  dueAtFor,
  extrasAfterWebEdit,
  mergeCommitments,
  myWorkRowFromCommitment,
  planMacWrite,
  readExtras,
  repeatForRule,
  toCommitmentDTO,
  toCommitmentListDTO,
  type PlanFrom,
} from "@/lib/my-work/mac-todo";
import type { CommitmentDTO } from "@/types/commitments";

// Foundry for Mac's to-dos are My work (§370): the translation keeps the Mac's contract.

const NOW = new Date("2026-12-15T10:00:00Z");
const opts = { create: false, now: NOW, newId: () => "new-id" };
const plan = (from: PlanFrom, input: Parameters<typeof planMacWrite>[1], create = false) => {
  const r = planMacWrite(from, input, { ...opts, create });
  if ("error" in r) throw new Error(r.error);
  return r.value;
};
const row = (over: Partial<PlanFrom> = {}): PlanFrom => ({ ...EMPTY_ROW, title: "Ring Sam", ...over });
const item = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  title: "Ring Sam",
  note: null,
  listId: null,
  dueDate: null,
  dueTime: null,
  repeat: null,
  status: "TODO",
  orderKey: 0,
  completedAt: null,
  createdAt: new Date("2026-12-01T09:00:00Z"),
  updatedAt: new Date("2026-12-02T09:00:00Z"),
  extras: null,
  ...over,
});

describe("reading a My work row as the Mac's commitment", () => {
  it("a to-do made on the web reads as a plain open manual one", () => {
    const dto = toCommitmentDTO(item({ dueDate: "2026-12-18", dueTime: "14:30", repeat: "WEEKLY" }));
    expect(dto).toMatchObject({
      id: "i1",
      state: "open",
      source: "manual",
      dueAt: "2026-12-18T14:30:00.000Z",
      recurrence: "weekly",
      tags: [],
      priority: 0,
      checklist: [],
      evening: false,
      someday: false,
      doneAt: null,
    });
  });

  it("done, and dismissed, come back as they went in", () => {
    const done = toCommitmentDTO(item({ status: "DONE", completedAt: NOW }));
    expect(done).toMatchObject({ state: "done", doneAt: NOW.toISOString() });
    const dismissed = toCommitmentDTO(item({ status: "DONE", completedAt: NOW, extras: { dismissed: true, source: "gmail" } }));
    expect(dismissed).toMatchObject({ state: "dismissed", doneAt: null, source: "gmail" });
  });

  it("keeps the exact due time only while the day is unchanged", () => {
    expect(dueAtFor("2026-12-18", null, "2026-12-18T09:30:00.000Z")).toBe("2026-12-18T09:30:00.000Z");
    expect(dueAtFor("2026-12-19", null, "2026-12-18T09:30:00.000Z")).toBe("2026-12-19T00:00:00.000Z");
    expect(dueAtFor(null, null, "2026-12-18T09:30:00.000Z")).toBeNull();
  });

  it("a malformed extras is read as nothing, never thrown", () => {
    expect(readExtras("nonsense")).toEqual({});
    expect(readExtras({ priority: 9, tags: "x", source: "fax", dueAt: "not a date" })).toEqual({});
  });

  it("a list carries its colour, symbol and area, and is never archived", () => {
    const dto = toCommitmentListDTO({ id: "l1", name: "Clients", orderKey: 2, createdAt: NOW, updatedAt: NOW, extras: { color: "blue", symbol: "star" } });
    expect(dto).toMatchObject({ id: "l1", color: "blue", symbol: "star", area: null, archived: false });
  });
});

describe("writing what the Mac sends", () => {
  it("a new to-do needs a title, and is clipped like Commitments", () => {
    expect(planMacWrite(EMPTY_ROW, { title: "  " }, { ...opts, create: true })).toEqual({ error: "A commitment needs a title." });
    expect(plan(EMPTY_ROW, { title: "x".repeat(300) }, true).columns.title).toHaveLength(140);
  });

  it("dueAt sets the UTC day and keeps the exact time; a rule My work has sets its repeat", () => {
    const p = plan(row(), { dueAt: "2026-12-18T23:30:00+01:00", recurrence: "weekdays" });
    expect(p.columns).toMatchObject({ dueDate: "2026-12-18", dueTime: null, repeat: "WEEKDAYS" });
    expect(p.extras).toMatchObject({ dueAt: "2026-12-18T22:30:00.000Z", recurrence: "weekdays" });
  });

  it("a rule My work hasn't got is kept for the Mac without a My work repeat", () => {
    const p = plan(row({ dueDate: "2026-12-18" }), { recurrence: "every:3:day" });
    expect(p.columns.repeat).toBeNull();
    expect(p.extras?.recurrence).toBe("every:3:day");
    expect(planMacWrite(row(), { recurrence: "sometimes" }, opts)).toMatchObject({ error: expect.stringContaining("A repeat must be") });
  });

  it("refuses what Commitments refused", () => {
    expect(planMacWrite(row(), { priority: 7 }, opts)).toMatchObject({ error: expect.stringContaining("Priority") });
    expect(planMacWrite(row(), { dueAt: "soon" }, opts)).toEqual({ error: "That date isn't valid." });
    expect(planMacWrite(row(), { state: "suggested" }, opts)).toHaveProperty("error");
  });

  it("dismissing marks it done in My work and dismissed for the Mac; reopening clears both", () => {
    const dismissed = plan(row(), { state: "dismissed" });
    expect(dismissed.columns).toMatchObject({ status: "DONE" });
    expect(dismissed.extras).toMatchObject({ dismissed: true });
    const reopened = plan(row({ status: "DONE", completedAt: NOW, extras: dismissed.extras }), { state: "open" });
    expect(reopened.columns).toMatchObject({ status: "TODO", completedAt: null });
    expect(reopened.extras?.dismissed).toBeUndefined();
  });

  it("completing a repeating one adds the next and stops this one repeating", () => {
    const from = row({ dueDate: "2026-12-15", repeat: "WEEKLY", extras: { recurrence: "weekly", dueAt: "2026-12-15T17:00:00.000Z", checklist: [{ id: "a", text: "x", done: true }] } });
    const p = plan(from, { state: "done" });
    expect(p.columns).toMatchObject({ status: "DONE", completedAt: NOW, repeat: null });
    expect(p.extras?.recurrence).toBeUndefined();
    expect(p.next?.columns).toMatchObject({ title: "Ring Sam", dueDate: "2026-12-22", repeat: "WEEKLY" });
    expect(p.next?.extras).toMatchObject({ recurrence: "weekly", dueAt: "2026-12-22T17:00:00.000Z", checklist: [{ id: "a", text: "x", done: false }] });
  });
});

describe("a web edit keeps the Mac's copy honest", () => {
  it("leaves a web-only to-do alone", () => {
    expect(extrasAfterWebEdit(null, { dueDate: "2026-12-20" }, null)).toBeUndefined();
  });
  it("a new day drops the exact time; a new repeat replaces the rule; reopening clears dismissed", () => {
    expect(extrasAfterWebEdit({ dueAt: "2026-12-18T09:30:00.000Z", tags: ["a"] }, { dueDate: "2026-12-20" }, null)).toEqual({ tags: ["a"] });
    expect(extrasAfterWebEdit({ recurrence: "every:3:day" }, { repeat: "MONTHLY" }, "MONTHLY")).toEqual({ recurrence: "monthly" });
    expect(extrasAfterWebEdit({ dismissed: true, source: "slack" }, { status: "TODO" }, null)).toEqual({ source: "slack" });
  });
});

describe("the one-off move", () => {
  const c = {
    id: "c1",
    title: "Send the timeline",
    notes: "n",
    dueAt: new Date("2026-12-18T17:00:00Z"),
    state: "dismissed",
    source: "manual",
    counterpart: null,
    quote: null,
    evidenceLabel: null,
    evidenceUrl: null,
    evidenceAt: null,
    reason: null,
    snoozedUntil: null,
    doneAt: null,
    listId: "gone",
    tags: [],
    priority: 0,
    startAt: null,
    evening: false,
    someday: false,
    remindAt: null,
    recurrence: "monthly",
    checklist: null,
    orderKey: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
  it("keeps the id, drops a list that no longer exists, and reads back as it was", () => {
    const r = myWorkRowFromCommitment(c, new Set(["l1"]));
    expect(r).toMatchObject({ id: "c1", listId: null, dueDate: "2026-12-18", repeat: "MONTHLY", status: "DONE", source: "MANUAL" });
    const back = toCommitmentDTO({ ...r, updatedAt: NOW });
    expect(back).toMatchObject({ id: "c1", state: "dismissed", dueAt: "2026-12-18T17:00:00.000Z", recurrence: "monthly", notes: "n" });
  });
  it("only a rule My work has becomes its repeat", () => {
    expect(repeatForRule("fortnightly", "2026-12-18")).toBeNull();
    expect(repeatForRule("daily", null)).toBeNull();
    expect(repeatForRule("daily", "2026-12-18")).toBe("DAILY");
  });
});

describe("the Mac's one list", () => {
  const dto = (id: string, orderKey: number, createdAt: string) => ({ id, orderKey, createdAt }) as CommitmentDTO;
  it("orders by orderKey, then newest first, and shows an id in both once", () => {
    const merged = mergeCommitments(
      [dto("s1", 0, "2026-12-01"), dto("t1", 9, "2026-12-01")],
      [dto("t1", 1, "2026-12-03"), dto("t2", 0, "2026-12-05")],
    );
    expect(merged.map((m) => m.id)).toEqual(["t2", "s1", "t1"]);
    expect(merged.find((m) => m.id === "t1")?.orderKey).toBe(1);
  });
});
