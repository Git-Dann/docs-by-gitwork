import { describe, expect, it } from "vitest";
import { clientVisibleSections } from "@/lib/wiki-client-visibility";

/**
 * The client's copy of a wiki carries the list of sections they can see.
 *
 * ⚠️ It exists because a second reader — the iOS app — reimplemented
 * `clientVisibleSections` by hand and drifted from it: a different order, and two
 * predicates that disagreed (`metrics` without its `source` check, `estimates`
 * without `isPlannable`). A client was shown a different set of sections depending
 * on whether they opened the app or the web.
 *
 * These cover the property that makes the field trustworthy: it is computed from
 * the TRIMMED copy, so it can never name a section whose content `forPublic` has
 * just removed.
 */

type AnyWiki = Parameters<typeof clientVisibleSections>[0];

/** A wiki with nothing switched on, as the builder would produce it. */
function bare(): AnyWiki {
  return {
    clientSlug: "northwind",
    hiddenSections: [],
    pages: [],
    changelog: [],
    blockers: [],
    intakeEnabled: false,
    deliveryEnabled: false,
    roundupEnabled: false,
    updates: { enabled: false, published: 0, latest: null },
    designSystem: null,
    timeline: { blocks: [], milestones: [] },
    monitors: { enabled: false, monitors: [] },
    documents: { enabled: false, documents: [] },
    launchpad: { enabled: false, assigned: false },
    insights: { enabled: false, boards: [] },
    costs: { enabled: false, items: [] },
    estimates: { enabled: false, estimates: [] },
    comparisons: { enabled: false, comparisons: [] },
    freePages: { enabled: false, pages: [] },
    sheets: { enabled: false, sheets: [] },
    board: { enabled: false, lanes: [], releases: [], areas: [] },
    support: { enabled: false, linked: false },
    metrics: { enabled: false, source: null, metrics: [] },
    meetings: { enabled: false, meetings: [] },
    clientPlatforms: { enabled: false, platforms: [] },
    drive: { enabled: false, linked: false, reader: null },
    codeHandover: { enabled: false, modules: [] },
  } as unknown as AnyWiki;
}

describe("clientVisibleSections", () => {
  it("always offers the dashboard, even on a wiki with nothing in it", () => {
    expect(clientVisibleSections(bare())).toEqual(["dashboard"]);
  });

  /**
   * ⚠️ THE PROPERTY THE FIELD RESTS ON. `forPublic` trims the client's copy —
   * hidden metrics removed, unpublishable comparisons dropped while
   * the section is off — and the predicates below read exactly those arrays. Computed
   * before the trim, the list would name a section whose content had just gone, which
   * is the blank page the predicates exist to prevent.
   */
  it("drops a section once its content has been trimmed away", () => {
    const withContent = {
      ...bare(),
      metrics: { enabled: true, source: "api", metrics: [{ key: "m", label: "M", value: 1 }] },
      comparisons: {
        enabled: true,
        comparisons: [{ id: "c", title: "T", columns: [{ id: "a", title: "A" }], rows: [{ id: "r", kind: "row", label: "L", cells: {} }] }],
      },
    } as unknown as AnyWiki;
    const before = clientVisibleSections(withContent);
    expect(before).toContain("metrics");
    expect(before).toContain("comparisons");

    // What `forPublic` leaves behind when every one of those is withheld.
    const trimmed = {
      ...withContent,
      metrics: { enabled: true, source: null, metrics: [] },
      comparisons: { enabled: false, comparisons: [] },
    } as unknown as AnyWiki;
    const after = clientVisibleSections(trimmed);
    expect(after).not.toContain("metrics");
    expect(after).not.toContain("comparisons");
  });

  it("offers Pages once it is on, even before anyone has written one (§180)", () => {
    expect(clientVisibleSections(bare())).not.toContain("pages");
    const on = { ...bare(), freePages: { enabled: true, pages: [] } } as unknown as AnyWiki;
    expect(clientVisibleSections(on)).toContain("pages");
  });

  it("never offers the retired Sheets section, even to a wiki that had it switched on (§127)", () => {
    const old = { ...bare(), sheets: { enabled: true, sheets: [{ id: "s", title: "S", columns: [{ id: "c1", title: "C" }], rows: [] }] } } as unknown as AnyWiki;
    expect(clientVisibleSections(old)).not.toContain("sheets");
  });

  it("offers the Board only with a card on it, and not once forPublic has emptied it", () => {
    const lane = (cards: number) => ({ key: "BACKLOG", total: { cards, other: 0 }, hidden: { cards: 0, other: 0 }, groups: [] });
    const withCard = { ...bare(), board: { enabled: true, lanes: [lane(1)], releases: [], areas: [] } } as unknown as AnyWiki;
    expect(clientVisibleSections(withCard)).toContain("board");
    const empty = { ...bare(), board: { enabled: true, lanes: [lane(0)], releases: [], areas: [] } } as unknown as AnyWiki;
    expect(clientVisibleSections(empty)).not.toContain("board");
    const off = { ...bare(), board: { enabled: false, lanes: [], releases: [], areas: [] } } as unknown as AnyWiki;
    expect(clientVisibleSections(off)).not.toContain("board");
  });

  /**
   * ⚠️ `metrics` needs its SOURCE as well as a figure — one of the two predicates
   * the app had got wrong. Without a source there is nothing behind the numbers.
   */
  it("needs a metrics source, not just a figure", () => {
    const noSource = {
      ...bare(),
      metrics: { enabled: true, source: null, metrics: [{ key: "m", label: "M", value: 1 }] },
    } as unknown as AnyWiki;
    expect(clientVisibleSections(noSource)).not.toContain("metrics");
  });

  /**
   * Monitors are offered to the client only when a PRODUCTION monitor is on: a wiki watching
   * nothing but staging has nothing to show them, and must not land them on an empty board.
   */
  it("offers Monitors only for a production monitor", () => {
    const stagingOnly = {
      ...bare(),
      monitors: { enabled: true, monitors: [{ id: "s", enabled: true, environment: "staging" }] },
    } as unknown as AnyWiki;
    expect(clientVisibleSections(stagingOnly)).not.toContain("monitors");
    const withProduction = {
      ...bare(),
      monitors: {
        enabled: true,
        monitors: [
          { id: "s", enabled: true, environment: "staging" },
          { id: "p", enabled: true, environment: "production" },
        ],
      },
    } as unknown as AnyWiki;
    expect(clientVisibleSections(withProduction)).toContain("monitors");
  });

  /** A section the operator hid from the client stays hidden. */
  it("honours hiddenSections for doc pages", () => {
    const wiki = {
      ...bare(),
      hiddenSections: ["api-docs"],
      pages: [{ id: "p", type: "API_DOCS", title: "API" }],
    } as unknown as AnyWiki;
    expect(clientVisibleSections(wiki)).not.toContain("api-docs");
  });

  /**
   * ⚠️ Golf Data is an internal console and never appears in a client's list, even
   * for the client whose pipeline it is.
   */
  it("never offers the internal Golf Data console to a client", () => {
    const wedge = { ...bare(), clientSlug: "wedge" } as unknown as AnyWiki;
    const sections = clientVisibleSections(wedge);
    expect(sections).toContain("course-requests");
    expect(sections).not.toContain("golf-data");
  });

  it("offers course requests to Gitwork's Wedge only, not a `wedge` client of another business (§270)", () => {
    const gitwork = { ...bare(), clientSlug: "wedge", gitworkSections: true } as unknown as AnyWiki;
    const other = { ...bare(), clientSlug: "wedge", gitworkSections: false } as unknown as AnyWiki;
    expect(clientVisibleSections(gitwork)).toContain("course-requests");
    expect(clientVisibleSections(other)).not.toContain("course-requests");
  });
});
