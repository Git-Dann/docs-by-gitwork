import { describe, expect, it } from "vitest";
import { buildTeamTree, dedupeTeam, descendantsOf, layoutTeamTree, readTeamChart, teamAlsoParents, teamMemberKey, teamParents } from "@/lib/wiki-team-chart";
import { pickProfileRecord, wikiTeamProfileOf, type WikiTeamProfileSource } from "@/lib/wiki-team-profile";

const m = (key: string, managerKey: string | null = null) => ({ key, managerKey });
const names = (ns: { member: { key: string }; children: unknown[] }[]): string[] => ns.map((n) => n.member.key);

describe("Team chart (§356)", () => {
  it("keys a login by user and anyone else by Staff record", () => {
    expect(teamMemberKey("u1", "c1")).toBe("u:u1");
    expect(teamMemberKey(null, "c1")).toBe("c:c1");
  });

  it("reads only well-formed keys from storage", () => {
    expect(readTeamChart({ "u:a": "", "u:b": "u:a", bad: "u:a", "u:c": "nope", "u:d": 3 })).toEqual({ "u:a": "", "u:b": "u:a" });
    expect(readTeamChart(null)).toEqual({});
    expect(readTeamChart(["u:a"])).toEqual({});
  });

  it("shows a lead who is also placed once, as a lead", () => {
    const leads = [{ ...m("u:syed"), lead: true }];
    const devs = [{ ...m("u:syed"), lead: false }, { ...m("c:waqar"), lead: false }];
    expect(dedupeTeam(leads, devs).map((p) => [p.key, p.lead])).toEqual([
      ["u:syed", true],
      ["c:waqar", false],
    ]);
  });

  it("builds Nomos' shape from the client's chart", () => {
    const people = [m("u:dan"), m("u:harry"), m("u:syed"), m("u:shahab"), m("u:waqar"), m("u:fahad")];
    const chart = { "u:harry": "", "u:dan": "u:harry", "u:syed": "u:harry", "u:shahab": "u:syed", "u:waqar": "u:shahab", "u:fahad": "u:shahab" };
    const roots = buildTeamTree(people, chart);
    expect(names(roots)).toEqual(["u:harry"]);
    expect(names(roots[0].children)).toEqual(["u:dan", "u:syed"]);
    expect(names(roots[0].children[1].children)).toEqual(["u:shahab"]);
    expect(names(roots[0].children[1].children[0].children)).toEqual(["u:waqar", "u:fahad"]);
  });

  it("puts whoever leads the most people first at the top, ties in team order", () => {
    const people = [m("u:dan"), m("u:syed"), m("u:harry"), m("u:other")];
    expect(names(buildTeamTree(people, { "u:dan": "u:harry", "u:syed": "u:harry" }))).toEqual(["u:harry", "u:other"]);
    expect(names(buildTeamTree(people, { "u:other": "u:syed" }))).toEqual(["u:syed", "u:dan", "u:harry"]);
  });

  it("falls back to the Staff manager, and the client's chart wins over it", () => {
    const people = [m("u:a"), m("u:b", "u:a"), m("u:c", "u:a")];
    expect(teamParents(people, {}).get("u:b")).toBe("u:a");
    // "" puts someone at the top on purpose, even with a manager on the team.
    expect(teamParents(people, { "u:b": "" }).get("u:b")).toBeNull();
    expect(teamParents(people, { "u:c": "u:b" }).get("u:c")).toBe("u:b");
  });

  it("ignores a manager who isn't on this team, and a line to yourself", () => {
    const people = [m("u:a", "u:elsewhere"), m("u:b")];
    expect(teamParents(people, { "u:b": "u:b" })).toEqual(new Map([["u:a", null], ["u:b", null]]));
  });

  it("breaks a loop rather than losing everyone in it", () => {
    const people = [m("u:a"), m("u:b"), m("u:c")];
    const roots = buildTeamTree(people, { "u:a": "u:b", "u:b": "u:c", "u:c": "u:a" });
    const all: string[] = [];
    const walk = (ns: typeof roots) => ns.forEach((n) => (all.push(n.member.key), walk(n.children)));
    walk(roots);
    expect(all.sort()).toEqual(["u:a", "u:b", "u:c"]);
    expect(roots.length).toBeGreaterThan(0);
  });

  it("never offers someone's own reports as their manager", () => {
    const people = [m("u:a"), m("u:b", "u:a"), m("u:c", "u:b")];
    const roots = buildTeamTree(people, {});
    expect([...descendantsOf(roots, "u:a")].sort()).toEqual(["u:b", "u:c"]);
    expect(descendantsOf(roots, "u:c").size).toBe(0);
  });

  it("centres each parent over its children", () => {
    const roots = buildTeamTree([m("u:p"), m("u:x", "u:p"), m("u:y", "u:p")], {});
    const { nodes, width, height } = layoutTeamTree(roots, { nodeW: 100, nodeH: 40, gapX: 20, gapY: 30 });
    const at = Object.fromEntries(nodes.map((n) => [n.member.key, n]));
    expect(width).toBe(220);
    expect(height).toBe(110);
    expect(at["u:x"].x).toBe(0);
    expect(at["u:y"].x).toBe(120);
    expect(at["u:p"].x).toBe(60);
    expect(at["u:x"].parentKey).toBe("u:p");
  });

  it("centres a parent over its own children, not over everyone below (§388)", () => {
    // Harry leads Dan (one report) and Syed (two): Harry sits midway between Dan and Syed.
    const roots = buildTeamTree(
      [m("u:harry"), m("u:dan", "u:harry"), m("u:syed", "u:harry"), m("c:shahab", "u:dan"), m("c:waqar", "u:syed"), m("c:fahad", "u:syed")],
      {},
    );
    const { nodes } = layoutTeamTree(roots, { nodeW: 100, nodeH: 40, gapX: 20, gapY: 30 });
    const x = Object.fromEntries(nodes.map((n) => [n.member.key, n.x]));
    expect(x["u:harry"]).toBe((x["u:dan"] + x["u:syed"]) / 2);
    expect(x["u:syed"]).toBe((x["c:waqar"] + x["c:fahad"]) / 2);
    expect(x["u:dan"]).toBe(x["c:shahab"]);
  });
});

const rec = (over: Partial<WikiTeamProfileSource> = {}): WikiTeamProfileSource => ({
  jobTitle: "Technical Lead",
  location: "Islamabad",
  bio: "ideas to actions",
  archivedAt: null,
  profilePublic: true,
  profileHeadline: "Technical Lead at Gitwork",
  profileSummary: "About me",
  profileCard: { layout: "photo-top", font: "clean", colour: "navy", pattern: "topo" },
  ...over,
});

describe("A second lead (§361)", () => {
  const team = [{ key: "u:harry" }, { key: "u:dan" }, { key: "u:syed" }, { key: "c:fahad" }, { key: "c:waqar" }];
  const base = { "u:harry": "", "u:dan": "u:harry", "u:syed": "u:harry", "c:fahad": "u:dan", "c:waqar": "u:syed" };

  it("keeps a second lead in the stored chart, and drops one that names nobody", () => {
    expect(readTeamChart({ ...base, "+c:fahad": "u:syed", "+c:waqar": "", "+bad": "u:dan" })).toEqual({ ...base, "+c:fahad": "u:syed" });
  });

  it("gives Fahad Syed as well as Dan, and places him under Dan", () => {
    const chart = { ...base, "+c:fahad": "u:syed", "+c:waqar": "u:dan" };
    const also = teamAlsoParents(team, chart);
    expect(also.get("c:fahad")).toBe("u:syed");
    expect(also.get("c:waqar")).toBe("u:dan");
    const dan = buildTeamTree(team, chart)[0].children.find((n) => n.member.key === "u:dan")!;
    expect(dan.children.map((n) => n.member.key)).toEqual(["c:fahad"]);
  });

  it("ignores a second lead that is themselves, their first lead, below them, off the team, or with no first lead", () => {
    const also = teamAlsoParents(team, {
      ...base,
      "u:harry": "",
      "+u:harry": "u:dan", // top of the chart: no first lead
      "+u:dan": "c:fahad", // reports to Dan
      "+u:syed": "u:harry", // same as their first
      "+c:fahad": "c:fahad", // themselves
      "+c:waqar": "u:gone", // not on the team
    });
    expect([...also]).toEqual([]);
  });
});

describe("Team profile cards (§356)", () => {
  it("shows the top of a live profile", () => {
    expect(wikiTeamProfileOf(rec())).toEqual({
      role: "Technical Lead at Gitwork",
      location: "Islamabad",
      tagline: "ideas to actions",
      about: "About me",
      banner: { colour: "navy", pattern: "topo" },
    });
  });

  it("shows only the job title while the person's profile is off", () => {
    expect(wikiTeamProfileOf(rec({ profilePublic: false }))).toEqual({ role: "Technical Lead", location: null, tagline: null, about: null, banner: null });
    expect(wikiTeamProfileOf(rec({ archivedAt: new Date() })).about).toBeNull();
  });

  it("prefers the record whose profile is live when someone has two", () => {
    const off = rec({ profilePublic: false });
    const on = rec();
    expect(pickProfileRecord([off, on])).toBe(on);
    expect(pickProfileRecord([rec({ archivedAt: new Date() }), off])).toBe(off);
    expect(pickProfileRecord([])).toBeNull();
  });
});
