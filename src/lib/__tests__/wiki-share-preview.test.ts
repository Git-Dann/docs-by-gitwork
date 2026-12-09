import { describe, expect, it } from "vitest";
import {
  buildWikiSharePreview,
  shareRelease,
  wikiShareDescription,
  wikiShareImagePath,
  wikiShareTitle,
  type WikiSharePreviewInput,
} from "@/lib/wiki-share-preview";
import type { WikiBoardRelease } from "@/types/wiki-board";

const now = new Date("2026-12-09T10:00:00Z");
const rel = (p: Partial<WikiBoardRelease> & { version: string }): WikiBoardRelease => ({
  id: p.version + (p.name ?? ""),
  label: p.version,
  name: null,
  startDate: null,
  endDate: null,
  cards: 0,
  done: 0,
  ...p,
});

const base: WikiSharePreviewInput = {
  clientName: "Big Wedge Golf",
  visible: ["dashboard", "board", "intake", "changelog"],
  section: "board",
  releases: [
    rel({ version: "v2.0.4", endDate: "2026-12-01T00:00:00Z", cards: 10, done: 10 }),
    rel({ version: "v2.0.5", name: "Q4: Refinement", endDate: "2026-12-14T00:00:00Z", cards: 12, done: 8 }),
    rel({ version: "v2.0.6", endDate: "2027-01-20T00:00:00Z", cards: 4, done: 0 }),
  ],
  changelog: [
    { version: "2.0.3", title: "Scoring fixes", status: "APPROVED", releasedAt: "2026-11-20T00:00:00Z" },
    { version: "2.0.10", title: "Course sync", status: "PENDING", releasedAt: null },
  ],
  requests: [
    { type: "BUG", status: "NEW" },
    { type: "BUG", status: "TRIAGED" },
    { type: "FEEDBACK", status: "PROMOTED" },
    { type: "BUG", status: "CLOSED" },
  ],
  now,
};

describe("wiki link preview", () => {
  it("a Plan link leads with the release that's on next: version, due date, progress", () => {
    const p = buildWikiSharePreview(base);
    expect(p).toMatchObject({
      section: "board",
      sectionLabel: "Plan",
      kicker: "Next release",
      title: "v2.0.5",
      subtitle: "Q4: Refinement",
      facts: ["Due Mon 14 Dec", "8 of 12 done"],
    });
    expect(p.progress).toBeCloseTo(8 / 12);
    expect(wikiShareTitle(p)).toBe("Big Wedge Golf · Plan · v2.0.5");
    expect(wikiShareDescription(p)).toBe("Next release: v2.0.5 · Q4: Refinement. Due Mon 14 Dec, 8 of 12 done.");
  });

  it("the wiki as a whole also leads with the next release", () => {
    const p = buildWikiSharePreview({ ...base, section: null });
    expect(p.section).toBeNull();
    expect(p.title).toBe("v2.0.5");
    expect(wikiShareTitle(p)).toBe("Big Wedge Golf · Wiki · v2.0.5");
  });

  it("never reads the Plan when the link doesn't show it", () => {
    const p = buildWikiSharePreview({ ...base, visible: ["dashboard", "changelog"], section: null });
    expect(p.title).toBe("Big Wedge Golf");
    expect(p.facts).toEqual([]);
    expect(JSON.stringify(p)).not.toContain("v2.0.5");
    // A ?section= for a page the link doesn't show opens on the wiki as a whole.
    expect(buildWikiSharePreview({ ...base, visible: ["dashboard"], section: "board" }).section).toBeNull();
  });

  it("one release in several sessions is one release, ending with its last session", () => {
    const r = shareRelease(
      [
        rel({ version: "v2.0.5", name: "Week 1", endDate: "2026-12-07T00:00:00Z", cards: 3, done: 3 }),
        rel({ version: "v2.0.5", name: "Week 2", endDate: "2026-12-21T00:00:00Z", cards: 5, done: 1 }),
      ],
      now,
    );
    expect(r).toMatchObject({ version: "v2.0.5", endDate: "2026-12-21T00:00:00Z", cards: 8, done: 4, name: null });
  });

  it("skips hidden and finished releases; a late unfinished one is said to be late", () => {
    const p = buildWikiSharePreview({
      ...base,
      releases: [
        rel({ version: "v1.9", endDate: "2026-11-01T00:00:00Z", cards: 4, done: 2 }),
        rel({ version: "v3.0", endDate: "2027-02-01T00:00:00Z", cards: 4, done: 0, hidden: true }),
      ],
    });
    expect(p).toMatchObject({ kicker: "Release", title: "v1.9", facts: ["Was due Sun 1 Nov", "2 of 4 done"] });
  });

  it("a Changelog link shows the newest version by number, and whether it's signed off", () => {
    const p = buildWikiSharePreview({ ...base, section: "changelog" });
    expect(p).toMatchObject({ title: "v2.0.10", subtitle: "Course sync", facts: ["Waiting for sign-off"] });
  });

  it("a Requests link counts what's open, and the bugs among them", () => {
    const p = buildWikiSharePreview({ ...base, section: "intake" });
    expect(p).toMatchObject({ title: "Requests", subtitle: "Big Wedge Golf", facts: ["3 open", "2 bugs"] });
    expect(wikiShareDescription(p)).toBe("Big Wedge Golf's Requests: 3 open, 2 bugs.");
  });

  it("points the image at the page the link opens on", () => {
    expect(wikiShareImagePath("wedge", "tok", "board")).toBe("/wiki/wedge/tok/share-image?section=board");
    expect(wikiShareImagePath("wedge", "tok", null)).toBe("/wiki/wedge/tok/share-image");
  });
});
