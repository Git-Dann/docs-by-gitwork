import { describe, expect, it } from "vitest";
import { mergeFields } from "../three-way";

const base = { title: "A", status: "TODO", dueDate: null };

describe("mergeFields: the client wins (CLAUDE.md §192)", () => {
  it("takes everything from the client's tool when there is no base yet", () => {
    const r = mergeFields({ base: null, local: { title: "old", status: "TODO", dueDate: null }, external: base });
    expect(r.decisions).toEqual([{ field: "title", action: "take-external" }]);
    expect(r.nextBase).toEqual(base);
  });

  it("does nothing when neither side changed", () => {
    const r = mergeFields({ base, local: base, external: base });
    expect(r.decisions).toEqual([]);
    expect(r.nextBase).toEqual(base);
  });

  it("takes a field only Jira changed", () => {
    const r = mergeFields({ base, local: base, external: { ...base, status: "DONE" } });
    expect(r.decisions).toEqual([{ field: "status", action: "take-external" }]);
    expect(r.nextBase.status).toBe("DONE");
  });

  it("keeps a field only Foundry changed, and leaves its base for the push", () => {
    const r = mergeFields({ base, local: { ...base, title: "Ours" }, external: base });
    expect(r.decisions).toEqual([{ field: "title", action: "push-local" }]);
    expect(r.nextBase.title).toBe("A");
  });

  it("both changed the same way: nothing to do, the base moves", () => {
    const r = mergeFields({ base, local: { ...base, title: "B" }, external: { ...base, title: "B" } });
    expect(r.decisions).toEqual([]);
    expect(r.nextBase.title).toBe("B");
  });

  it("both changed differently: Jira wins and the lost value is reported", () => {
    const r = mergeFields({ base, local: { ...base, title: "Ours" }, external: { ...base, title: "Theirs" } });
    expect(r.decisions).toEqual([{ field: "title", action: "take-external", overwrittenLocal: "Ours" }]);
    expect(r.nextBase.title).toBe("Theirs");
  });

  it("decides each field on its own", () => {
    const r = mergeFields({ base, local: { ...base, status: "DOING" }, external: { ...base, title: "Renamed" } });
    expect(r.decisions).toEqual([
      { field: "title", action: "take-external" },
      { field: "status", action: "push-local" },
    ]);
    expect(r.nextBase).toEqual({ ...base, title: "Renamed" });
  });

  it("treats a missing value and null as the same", () => {
    const r = mergeFields({ base: { dueDate: null }, local: {}, external: { dueDate: null } });
    expect(r.decisions).toEqual([]);
  });
});
