import { describe, expect, it } from "vitest";
import { externalRelease, releaseIdFromName, sameRelease, splitReleaseName, worthBringingIn } from "@/lib/integrations/release";
import { parseFeed, parsePush } from "@/lib/integrations/feed-map";
import { RELEASE_LIMITS } from "@/lib/tasks/releases";

const local = (version: string, name: string | null = null) => ({ version, name, changelogVersion: null });

describe("releases from a client's tool (CLAUDE.md §448)", () => {
  it("splits a version from its name, and never loses the end of a long one", () => {
    expect(splitReleaseName("v2.0.4 - Big refresh")).toEqual({ version: "v2.0.4", name: "Big refresh" });
    expect(splitReleaseName("2.1")).toEqual({ version: "2.1", name: null });
    expect(splitReleaseName("Sprint 14")).toEqual({ version: "Sprint 14", name: null });
    const long = "The big autumn relaunch of the whole members area and shop";
    const s = splitReleaseName(long);
    expect(s.version.length).toBeLessThanOrEqual(RELEASE_LIMITS.version);
    expect(`${s.version} ${s.name}`).toBe(long);
    expect(splitReleaseName("x".repeat(300)).version).toHaveLength(RELEASE_LIMITS.version);
  });

  it("reads dates, and drops a start that comes after the end", () => {
    expect(externalRelease({ id: 7, name: " 2.1 ", startDate: "2027-01-01", endDate: "2027-01-31T10:00:00Z", released: true })).toEqual({ id: "7", name: "2.1", startDate: "2027-01-01", endDate: "2027-01-31", released: true, archived: false });
    expect(externalRelease({ id: 7, name: "2.1", startDate: "2027-02-01", endDate: "2027-01-31" })).toMatchObject({ startDate: null, endDate: "2027-01-31" });
    expect([externalRelease({ id: null, name: "a" }), externalRelease({ id: 1, name: " " })]).toEqual([null, null]);
  });

  it("knows a release that's here already by its version or its words, and nothing looser", () => {
    const here = [local("2.1", "Checkout"), local("2.10"), local("Summer launch")];
    const find = (name: string) => sameRelease(externalRelease({ id: 1, name })!, here).map((r) => r.version);
    expect(find("v2.1 - Something else")).toEqual(["2.1"]);
    expect(find("summer LAUNCH")).toEqual(["Summer launch"]);
    expect(find("Checkout")).toEqual(["2.1"]);
    expect([find("2.11"), find("Summer"), find("Launch 2")]).toEqual([[], [], []]);
  });

  it("leaves history where it is", () => {
    const now = new Date("2026-12-23T00:00:00Z");
    const r = (over: object) => ({ id: "1", name: "1", startDate: null, endDate: null, released: false, archived: false, ...over });
    expect([r({}), r({ released: true, endDate: "2026-11-30" }), r({ released: true, endDate: "2026-01-01" }), r({ released: true }), r({ archived: true })].map((x) => worthBringingIn(x, now))).toEqual([true, true, false, false, false]);
  });

  it("a feed's release column names one, and a blank there means none", () => {
    const r = parseFeed("id,title,Fix version\n1,A,Version  2.1\n2,B,\n");
    if ("error" in r) throw new Error(r.error);
    expect(r.items.map((i) => [i.releaseId, i.releaseName])).toEqual([[releaseIdFromName("version 2.1"), "Version  2.1"], [null, undefined]]);
    const none = parseFeed("id,title,version\n1,A,3\n");
    if ("error" in none) throw new Error(none.error);
    expect(none.items[0].releaseId).toBeUndefined();
  });
});

describe("what an automation sends", () => {
  const push = (doc: unknown) => {
    const r = parsePush(JSON.stringify(doc), false);
    if ("error" in r) throw new Error(r.error);
    return r;
  };
  it("takes one item, a list, or { items }, and only the fields that were sent", () => {
    expect(push({ id: 4, status: "Done" }).items[0]).toMatchObject({ id: "4", fields: { status: "DONE" } });
    expect(Object.keys(push({ id: 4, status: "Done" }).items[0].fields)).toEqual(["status"]);
    expect(push([{ title: "A" }, { title: "B" }]).items).toHaveLength(2);
    expect(push({ items: [{ title: "A" }, { nonsense: 1 }] })).toMatchObject({ skipped: 1, items: [{ fields: { title: "A" } }] });
    // An item's own lists aren't the items.
    expect(push({ title: "A", labels: [{ name: "x" }, { name: "y" }] }).items).toHaveLength(1);
  });
  it("clears a date or release that's sent empty, and leaves one that isn't sent", () => {
    expect(push({ id: 1, due: null, release: "" }).items[0]).toMatchObject({ fields: { dueDate: null }, releaseId: null });
    expect(push({ id: 1, title: "A" }).items[0].releaseId).toBeUndefined();
  });
  it("reads a form, folds repeats together, and says what's wrong with the rest", () => {
    const f = parsePush("title=Fix+login&status=In+progress", true);
    expect(f).toMatchObject({ items: [{ fields: { title: "Fix login", status: "DOING" } }] });
    expect(push([{ id: 1, title: "A" }, { id: 1, status: "Done" }]).items).toMatchObject([{ fields: { title: "A", status: "DONE" } }]);
    expect(parsePush("nope", false)).toMatchObject({ error: expect.stringMatching(/JSON/) });
    expect(parsePush("{}", false)).toMatchObject({ error: expect.stringMatching(/id or a title/) });
    expect(parsePush(JSON.stringify(Array(201).fill({ title: "x" })), false)).toMatchObject({ error: expect.stringMatching(/200/) });
    expect(parsePush("null", false)).toMatchObject({ error: expect.any(String) });
  });
});
