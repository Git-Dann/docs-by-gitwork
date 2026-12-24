import { describe, expect, it } from "vitest";
import {
  cadenceOf,
  groupByOwner,
  likelyHomeDomain,
  makePeopleResolver,
  meetingKind,
  meetingSeries,
  nameFromEmail,
  parseTranscript,
  seriesKey,
  speakerShare,
  splitOwners,
} from "@/lib/meeting-insights";

describe("seriesKey", () => {
  it("drops the parts that change from call to call", () => {
    expect(seriesKey("Campfire weekly — 18 Nov 2026")).toBe("campfire weekly");
    expect(seriesKey("Campfire weekly (2)")).toBe("campfire weekly");
    expect(seriesKey("Campfire weekly 2026-11-25")).toBe("campfire weekly");
    expect(seriesKey("Campfire weekly #12")).toBe("campfire weekly");
    expect(seriesKey("Sprint 4 planning")).toBe("sprint planning");
  });

  it("reads x, × and & alike", () => {
    expect(seriesKey("Northwind × Gitwork")).toBe(seriesKey("Northwind x Gitwork"));
    expect(seriesKey("Northwind & Gitwork")).toBe(seriesKey("Northwind x Gitwork"));
  });
});

describe("cadenceOf", () => {
  const thursdays = ["2026-11-05T10:00:00Z", "2026-11-12T10:00:00Z", "2026-11-19T10:00:00Z", "2026-11-26T10:00:00Z"];

  it("names a weekly rhythm with its day", () => {
    expect(cadenceOf(thursdays)).toBe("Every Thursday");
  });

  it("names a fortnightly one", () => {
    expect(cadenceOf(["2026-11-02T10:00:00Z", "2026-11-16T10:00:00Z", "2026-11-30T10:00:00Z"])).toBe("Every other Monday");
  });

  it("says weekly without a day when the days wander", () => {
    expect(cadenceOf(["2026-11-02T10:00:00Z", "2026-11-10T10:00:00Z", "2026-11-19T10:00:00Z", "2026-11-27T10:00:00Z"])).toBe("Weekly");
  });

  it("does not invent a cadence from one date or wide gaps", () => {
    expect(cadenceOf([thursdays[0]])).toBeNull();
    expect(cadenceOf(["2026-01-01T10:00:00Z", "2026-06-01T10:00:00Z"])).toBeNull();
    expect(cadenceOf([null, null])).toBeNull();
  });
});

describe("meetingSeries", () => {
  const m = (id: string, title: string, startedAt: string | null) => ({ id, title, startedAt });

  it("finds recurring series, busiest first, and leaves one-off calls out", () => {
    const { series, seriesById } = meetingSeries([
      m("1", "Weekly sync", "2026-11-26T10:00:00Z"),
      m("2", "Weekly sync", "2026-11-19T10:00:00Z"),
      m("3", "Weekly sync", "2026-11-12T10:00:00Z"),
      m("4", "Design review", "2026-11-20T10:00:00Z"),
      m("5", "Design review (2)", "2026-11-27T10:00:00Z"),
      m("6", "Kick-off", "2026-10-01T10:00:00Z"),
    ]);
    expect(series.map((s) => [s.label, s.count])).toEqual([["Weekly sync", 3], ["Design review (2)", 2]]);
    expect(series[0].tone).toBe("blue");
    expect(series[1].tone).toBe("emerald");
    expect(series[0].cadence).toBe("Every Thursday");
    expect(seriesById.get("6")).toBeUndefined();
    expect(seriesById.get("5")?.key).toBe("design review");
  });
});

describe("meetingKind", () => {
  const home = ["gitwork.co.uk"];
  it("reads 1:1, team and client calls from who attended", () => {
    expect(meetingKind(["a@gitwork.co.uk", "b@northwind.co"], home)).toBe("one-to-one");
    expect(meetingKind(["a@gitwork.co.uk", "b@gitwork.co.uk", "c@gitwork.co.uk"], home)).toBe("internal");
    expect(meetingKind(["a@gitwork.co.uk", "b@gitwork.co.uk", "c@northwind.co"], home)).toBe("client");
  });
  it("does not guess with no addresses", () => {
    expect(meetingKind([], home)).toBeNull();
  });
});

describe("likelyHomeDomain", () => {
  it("is the domain on the most calls", () => {
    expect(
      likelyHomeDomain([
        { attendees: ["a@gitwork.co.uk", "p@northwind.co"] },
        { attendees: ["a@gitwork.co.uk", "b@gitwork.co.uk"] },
        { attendees: ["b@gitwork.co.uk", "p@northwind.co", "q@northwind.co"] },
      ]),
    ).toBe("gitwork.co.uk");
    expect(likelyHomeDomain([])).toBeNull();
  });
});

it("nameFromEmail reads a name out of an address", () => {
  expect(nameFromEmail("alex.rivera@gitwork.co.uk")).toBe("Alex Rivera");
  expect(nameFromEmail("ops@northwind.co")).toBe("Ops");
});

describe("groupByOwner", () => {
  it("groups by person, most open work first, unassigned last", () => {
    const groups = groupByOwner([
      { owner: null, done: false },
      { owner: "Priya", done: true },
      { owner: "Alex Rivera", done: false },
      { owner: "alex  rivera", done: false },
      { owner: "Priya", done: false },
    ]);
    expect(groups.map((g) => [g.owner, g.items.length])).toEqual([["Alex Rivera", 2], ["Priya", 2], [null, 1]]);
  });
});

describe("splitOwners", () => {
  it("reads two people out of one owner field", () => {
    expect(splitOwners("Harry Brown, Dan Lindsay")).toEqual(["Harry Brown", "Dan Lindsay"]);
    expect(splitOwners("Alex & Jess")).toEqual(["Alex", "Jess"]);
    expect(splitOwners("Alex and Jess (Northwind)")).toEqual(["Alex", "Jess (Northwind)"]);
    expect(splitOwners("Marco / Sam")).toEqual(["Marco", "Sam"]);
  });
  it("keeps a single owner, a bracketed comma and a lower-case tail whole", () => {
    expect(splitOwners("Jess (Northwind, London)")).toEqual(["Jess (Northwind, London)"]);
    expect(splitOwners("Gitwork team, design")).toEqual(["Gitwork team, design"]);
    expect(splitOwners("  ")).toEqual([]);
    expect(splitOwners(null)).toEqual([]);
  });
  it("puts a shared item in each owner's list", () => {
    const groups = groupByOwner([{ owner: "Harry Brown, Dan Lindsay", done: false }, { owner: "Dan Lindsay", done: false }]);
    expect(groups.map((g) => [g.owner, g.items.length])).toEqual([["Dan Lindsay", 2], ["Harry Brown", 1]]);
  });
});

describe("parseTranscript", () => {
  const doc = [
    "Summary",
    "Search is on track.",
    "Note: this is not a speaker line.",
    "📖 Transcript",
    "00:00:00",
    "Alex Rivera: Okay, let's get started.",
    "Two things carried over.",
    "Priya Raman: The design doc's done.",
    "00:01:10",
    "Marcus Chen: I'm blocked on the API review.",
    "Alex Rivera: Let's get you unblocked today.",
  ].join("\n");

  it("reads speaker turns, with timestamps and continuation lines", () => {
    const { notes, turns } = parseTranscript(doc);
    expect(turns).toHaveLength(4);
    expect(turns[0]).toEqual({ speaker: "Alex Rivera", text: "Okay, let's get started. Two things carried over.", at: "00:00:00" });
    expect(turns[2].at).toBe("00:01:10");
    expect(notes).toContain("Search is on track.");
    expect(notes).not.toContain("Transcript");
  });

  it("treats a doc with no real transcript as notes", () => {
    const { notes, turns } = parseTranscript("Summary\nNote: one line\nDetails: more");
    expect(turns).toEqual([]);
    expect(notes).toContain("Note: one line");
    expect(parseTranscript(null)).toEqual({ notes: "", turns: [] });
  });

  it("speakerShare ranks speakers by how much they said", () => {
    const share = speakerShare(parseTranscript(doc).turns);
    expect(share[0].speaker).toBe("Alex Rivera");
    expect(share.reduce((n, s) => n + s.share, 0)).toBeCloseTo(1);
  });
});

describe("makePeopleResolver", () => {
  const team = [
    { name: "Alex Rivera", email: "alex@gitwork.co.uk", src: "/a.png", role: "Lead developer", href: "/app/staff/c1" },
    { name: "Marco Bianchi", email: "marco@gitwork.co.uk", src: null, role: null, href: null },
    { name: "Marco Rossi", email: "mr@gitwork.co.uk" },
  ];
  const portal = makePeopleResolver({ team, homeDomain: "gitwork.co.uk", clientName: "Northwind", unknownIsClient: true });
  const wiki = makePeopleResolver({ team, homeDomain: null, clientName: "Northwind", unknownIsClient: false });

  it("doesn't call an unnamed voice one of the client's people", () => {
    expect(portal.byName("Speaker 2")).toMatchObject({ name: "Speaker 2", side: "unknown", role: null });
  });

  it("finds a teammate by address, full name or a first name only they have", () => {
    expect(portal.byEmail("ALEX@gitwork.co.uk")).toMatchObject({ name: "Alex Rivera", src: "/a.png", side: "us", href: "/app/staff/c1" });
    expect(portal.byName("alex rivera").side).toBe("us");
    expect(portal.byName("Alex").name).toBe("Alex Rivera");
    // Two Marcos: a first name alone is not enough.
    expect(portal.byName("Marco").side).toBe("client");
    expect(wiki.byName("Marco").side).toBe("unknown");
  });

  it("puts the client's people on the client's side, with their company", () => {
    expect(portal.byEmail("priya@northwind.co")).toMatchObject({ name: "Priya", side: "client", role: "Northwind" });
    expect(wiki.byName("Priya (Northwind)")).toMatchObject({ name: "Priya", side: "client", role: "Northwind" });
  });

  it("keeps one of ours on our side without an account", () => {
    expect(portal.byEmail("sam.okafor@gitwork.co.uk")).toMatchObject({ name: "Sam Okafor", side: "us" });
  });
});
