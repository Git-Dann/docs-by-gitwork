import { describe, expect, it } from "vitest";
import { planChildWrites } from "@/server/documents/child-writes";

/**
 * The rule this encodes: a row the payload still mentions KEEPS ITS ID.
 *
 * Timeline phases were written delete-all-then-recreate on every save, which minted new cuids
 * each time. That is not merely wasteful — a payment-schedule row inside the costing block stores
 * `timelinePhaseId`, and `cost-breakdown-table` resolves it with `phases.find(p => p.id === …)`.
 * So every autosave silently broke the link: the row kept an id that matched nothing, and the
 * payment schedule lost its phase. Nothing in the UI said so.
 *
 * It is tested here rather than through the database because "did this id survive" is exactly
 * what an integration test over a 900ms autosave is worst at showing.
 */

/** A minimal child row: an optional id (as every real one has) plus one field to carry. */
interface Row {
  id?: string;
  name: string;
}

const fields = (row: Row) => ({ name: row.name });

describe("planChildWrites keeps ids stable", () => {
  it("UPDATES a row that already exists rather than replacing it", () => {
    const plan = planChildWrites(["p1", "p2"], [{ id: "p1", name: "Discovery" }], fields);

    expect(plan.updates).toEqual([{ id: "p1", fields: { name: "Discovery" } }]);
    expect(plan.creates).toEqual([]);
    // p2 is gone from the payload, so it goes — but p1 was never destroyed.
    expect(plan.deleteIds).toEqual(["p2"]);
  });

  it("is the whole point: an id in, the same id out", () => {
    // The regression, stated directly. Under delete-and-recreate this was false for every row.
    const before = ["p1", "p2", "p3"];
    const plan = planChildWrites(
      before,
      before.map((id) => ({ id, name: id })),
      fields,
    );

    expect(plan.updates.map((u) => u.id)).toEqual(before);
    expect(plan.deleteIds).toEqual([]);
    expect(plan.creates).toEqual([]);
  });

  it("honours a client-minted id for a NEW row", () => {
    // The operator links a payment row to a phase they just added, before the first save. If the
    // server dropped that id and minted its own, the link they just made would break instantly.
    const plan = planChildWrites([], [{ id: "local-1", name: "Build" }] satisfies Row[], fields);

    expect(plan.creates).toEqual([{ name: "Build", id: "local-1" }]);
  });

  it("creates a row that arrives without an id at all", () => {
    const plan = planChildWrites([], [{ name: "Handover" }] satisfies Row[], fields);

    expect(plan.creates).toEqual([{ name: "Handover" }]);
    expect(plan.creates[0]).not.toHaveProperty("id");
  });

  it("deletes only what the payload dropped", () => {
    const plan = planChildWrites(["a", "b", "c"], [{ id: "b", name: "B" }], fields);

    expect(new Set(plan.deleteIds)).toEqual(new Set(["a", "c"]));
  });

  it("an empty payload clears the collection", () => {
    expect(planChildWrites(["a"], [], fields).deleteIds).toEqual(["a"]);
  });

  it("passes the index through, so sortOrder can default to position", () => {
    const plan = planChildWrites(
      [],
      [{ name: "first" }, { name: "second" }] satisfies Row[],
      (row: Row, index: number) => ({ name: row.name, sortOrder: index }),
    );

    expect(plan.creates).toEqual([
      { name: "first", sortOrder: 0 },
      { name: "second", sortOrder: 1 },
    ]);
  });
});

describe("the writers actually use it", () => {
  it("no document child collection is still delete-all-then-recreate", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(__dirname, "..", "..", "documents.ts"), "utf8");

    // `deleteMany({ where: { documentId: id } })` is the signature of the old strategy: it wipes
    // the whole collection regardless of what the payload kept.
    for (const model of ["costLineItem", "timelinePhase"]) {
      expect(
        source.includes(`tx.${model}.deleteMany({ where: { documentId: id } })`),
        `${model} still wipes the whole collection on every save`,
      ).toBe(false);
    }
  });
});
