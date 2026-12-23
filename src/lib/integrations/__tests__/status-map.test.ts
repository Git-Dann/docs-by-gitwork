/** Where a tool's own statuses go (CLAUDE.md §448). */
import { describe, expect, it } from "vitest";
import { rowItem } from "@/lib/integrations/feed-map";
import { statusFromName, statusGuess, type ExternalItem } from "@/lib/integrations/item";
import { mapStatus, noteStatus, parseSeen, parseStatusMap, STATUS_NAMES_MAX, statusPlaces, type SeenStatus } from "@/lib/integrations/status-map";

const row = (status: string, over: Record<string, unknown> = {}) => rowItem({ id: "1", title: "A", status, ...over }) as ExternalItem;

describe("where statuses go", () => {
  it("is guessed from the name, and unknown is told apart from To do", () => {
    expect([statusGuess("To do"), statusGuess("Cooking"), statusFromName("Cooking")]).toEqual(["TODO", null, "TODO"]);
  });
  it("is the team's answer when there is one, however it's spelt", () => {
    const map = parseStatusMap({ statusNames: [{ name: " cooking ", status: "DOING" }] });
    expect(mapStatus(row("Cooking"), map).fields.status).toBe("DOING");
    expect(mapStatus(row("Eating"), map).fields.status).toBe("TODO");
  });
  it("leaves one ticked off as done", () => {
    const map = parseStatusMap({ statusNames: [{ name: "Cooking", status: "DOING" }] });
    expect(mapStatus(row("Cooking", { done: true }), map).fields.status).toBe("DONE");
  });
  it("says nothing about a status that wasn't sent", () => {
    const { status: _gone, ...fields } = row("Cooking").fields;
    expect(mapStatus({ ...row("Cooking"), fields }, parseStatusMap({ statusNames: [{ name: "Cooking", status: "DOING" }] })).fields).not.toHaveProperty("status");
  });
  it("puts the ones that need an answer first, until they have one", () => {
    const stats = { statuses: [{ name: "Done", status: "DONE" }, { name: "Cooking", status: "TODO" }] };
    expect(statusPlaces(stats, null)).toEqual([{ name: "Cooking", status: "TODO", unsure: true }, { name: "Done", status: "DONE", unsure: false }]);
    // Saying "yes, To do" is an answer.
    expect(statusPlaces(stats, { statusNames: [{ name: "Cooking", status: "TODO" }] }).some((s) => s.unsure)).toBe(false);
  });
  it("shrugs at anything else in the column", () => {
    for (const bad of [null, 1, "x", [], { statusNames: "x" }, { statusNames: [null, { name: "A" }, { name: "A", status: "NOPE" }] }]) expect(parseStatusMap(bad).size).toBe(0);
    for (const bad of [null, 1, { statuses: {} }, { statuses: [null, { name: "", status: "DONE" }] }]) expect(parseSeen(bad)).toEqual([]);
  });
  it("remembers so many and no more", () => {
    const seen = new Map<string, SeenStatus>();
    for (let i = 0; i < STATUS_NAMES_MAX + 20; i++) noteStatus(seen, row(`Lane ${i}`));
    expect(seen.size).toBe(STATUS_NAMES_MAX);
  });
});

describe("a release column", () => {
  it("left blank is no release; one that can't be read, or isn't there, says nothing", () => {
    expect(rowItem({ id: "1", title: "A", Sprint: null })?.releaseId).toBeNull();
    expect(rowItem({ id: "1", title: "A", Sprint: undefined })?.releaseId).toBeUndefined();
    expect(rowItem({ id: "1", title: "A" })?.releaseId).toBeUndefined();
  });
});
