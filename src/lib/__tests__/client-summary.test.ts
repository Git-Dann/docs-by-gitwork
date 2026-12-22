/**
 * The client summary board's arithmetic and ordering.
 *
 * ⚠️ This file used to be mostly about a derived attention level — red/amber, "needs
 * attention", "unmeasured". That concept was removed from the product (the board is a
 * place to WRITE a summary, not a status dashboard), so those tests went with it rather
 * than being left asserting behaviour nobody can see. What remains is what the page
 * still promises: a note that carries its age, hidden clients that can come back, and a
 * predictable order.
 */
import { describe, expect, it } from "vitest";
import {
  NOTE_STALE_DAYS,
  assessClient,
  buildSummaryBoard,
  type SummaryClientInput,
} from "@/lib/client-summary";

const NOW = new Date("2026-09-23T12:00:00.000Z");

function client(over: Partial<SummaryClientInput> = {}): SummaryClientInput {
  return {
    id: "c1",
    slug: "c1",
    name: "Client One",
    hidden: false,
    devCount: 0,
    deliveredThisWeek: 0,
    inFlight: 0,
    planned: 0,
    note: null,
    detail: null,
    noteAt: null,
    ...over,
  };
}

function daysAgo(n: number): string {
  return new Date(NOW.getTime() - n * 86_400_000).toISOString();
}

describe("a written note carries its age", () => {
  it("reports how old it is", () => {
    const c = assessClient(client({ note: "Fine", noteAt: daysAgo(3) }), NOW);
    expect(c.noteAgeDays).toBe(3);
    expect(c.noteStale).toBe(false);
  });

  it("marks one past the threshold as stale", () => {
    /**
     * ⚠️ The whole point. Prose sitting beside figures that updated this morning reads
     * as current forever — a three-week-old "all on track" is the most misleading
     * thing this page could show.
     */
    const c = assessClient(
      client({ note: "All on track", noteAt: daysAgo(NOTE_STALE_DAYS + 1) }),
      NOW,
    );
    expect(c.noteStale).toBe(true);
  });

  it("does not go stale exactly ON the threshold", () => {
    const c = assessClient(client({ note: "x", noteAt: daysAgo(NOTE_STALE_DAYS) }), NOW);
    expect(c.noteStale).toBe(false);
  });

  it("treats an unparseable stamp as unknown age, never as today", () => {
    // ⚠️ 0 would render as "Updated today" on a note of unknown vintage.
    const c = assessClient(client({ note: "x", noteAt: "not-a-date" }), NOW);
    expect(c.noteAgeDays).toBeNull();
    expect(c.noteStale).toBe(true);
  });

  it("says nothing about the age of a card nobody has written on", () => {
    const c = assessClient(client(), NOW);
    expect(c.noteAgeDays).toBeNull();
    expect(c.noteStale).toBe(false);
  });

  it("counts the FULLER update as having been written about", () => {
    /**
     * ⚠️ A long update with no short line still means someone looked at this client.
     * Marking it stale while that sits underneath, unread, is the same lie in the
     * other direction.
     */
    const fresh = assessClient(client({ detail: "Long account", noteAt: daysAgo(2) }), NOW);
    expect(fresh.noteStale).toBe(false);
    const old = assessClient(
      client({ detail: "Long account", noteAt: daysAgo(NOTE_STALE_DAYS + 5) }),
      NOW,
    );
    expect(old.noteStale).toBe(true);
  });
});

describe("the board", () => {
  const clients = [
    client({ id: "z", name: "Zephyr" }),
    client({ id: "a", name: "Ardent" }),
    client({ id: "m", name: "Midway" }),
    client({ id: "h1", name: "Bygone", hidden: true }),
    client({ id: "h2", name: "Absent", hidden: true }),
  ];
  const board = buildSummaryBoard(clients, NOW);

  it("is alphabetical, so the order is one a person can predict", () => {
    /**
     * ⚠️ It used to sort worst-first off a derived attention level. With that judgement
     * gone from the page, ordering by an invisible signal would mean cards moved for
     * reasons nobody could see.
     */
    expect(board.cards.map((c) => c.name)).toEqual(["Ardent", "Midway", "Zephyr"]);
  });

  it("keeps hidden clients off the board", () => {
    expect(board.cards.map((c) => c.id)).not.toContain("h1");
  });

  it("returns the hidden ones, not just how many", () => {
    // ⚠️ A count with no way back is a dead end — the first UI had a "manage in
    // Portal" link that called nothing.
    expect(board.hiddenCards.map((c) => c.name)).toEqual(["Absent", "Bygone"]);
    expect(board.hidden).toBe(board.hiddenCards.length);
  });

  it("assesses hidden clients the same way, so restoring one is not a surprise", () => {
    const withNote = buildSummaryBoard(
      [client({ id: "h", name: "Held", hidden: true, note: "x", noteAt: daysAgo(30) })],
      NOW,
    );
    expect(withNote.hiddenCards[0].noteStale).toBe(true);
  });

  it("copes with an empty workspace", () => {
    const empty = buildSummaryBoard([], NOW);
    expect(empty.cards).toEqual([]);
    expect(empty.hidden).toBe(0);
  });
});

describe("the card's lead line (§394)", () => {
  it("leads with a weekly update published after the note", () => {
    const c = assessClient(
      client({ note: "Old note", noteAt: daysAgo(84), latestUpdate: { subject: "Release 2.3 is live", publishedAt: daysAgo(3) } }),
      NOW,
    );
    expect(c.headline).toEqual({ text: "Release 2.3 is live", source: "update", ageDays: 3, stale: false });
    // The note's own age is unchanged, for the detail view.
    expect(c.noteStale).toBe(true);
  });

  it("keeps a note written after the latest update", () => {
    const c = assessClient(
      client({ note: "Fresh note", noteAt: daysAgo(1), latestUpdate: { subject: "Older update", publishedAt: daysAgo(6) } }),
      NOW,
    );
    expect(c.headline?.source).toBe("note");
    expect(c.headline?.text).toBe("Fresh note");
  });

  it("uses the update when nothing was written, and nothing when neither exists", () => {
    expect(assessClient(client({ latestUpdate: { subject: "Week 50", publishedAt: daysAgo(20) } }), NOW).headline).toEqual({
      text: "Week 50",
      source: "update",
      ageDays: 20,
      stale: true,
    });
    expect(assessClient(client({}), NOW).headline).toBeNull();
  });

  it("never lets an update with an unreadable date win", () => {
    const c = assessClient(client({ note: "Note", noteAt: daysAgo(40), latestUpdate: { subject: "x", publishedAt: "nope" } }), NOW);
    expect(c.headline?.source).toBe("note");
  });
});

describe("Dispatch's Friday summary on the card (§395)", () => {
  it("leads when it is the newest line", () => {
    const c = assessClient(
      client({
        note: "Old note",
        noteAt: daysAgo(30),
        latestUpdate: { subject: "Update", publishedAt: daysAgo(10) },
        weekSummary: { text: "Finished the search filters.", at: daysAgo(0), tasks: 3 },
      }),
      NOW,
    );
    expect(c.headline).toEqual({ text: "Finished the search filters.", source: "dispatch", ageDays: 0, stale: false });
  });

  it("says nothing was finished for an empty week", () => {
    const c = assessClient(client({ weekSummary: { text: null, at: daysAgo(1), tasks: 0 } }), NOW);
    expect(c.headline?.text).toBe("Nothing finished this week.");
  });

  it("gives way to a note written after it, and to a note on the same day", () => {
    expect(
      assessClient(client({ note: "Mine", noteAt: daysAgo(0), weekSummary: { text: "Auto", at: daysAgo(2), tasks: 1 } }), NOW).headline?.source,
    ).toBe("note");
    expect(
      assessClient(client({ note: "Mine", noteAt: daysAgo(1), weekSummary: { text: "Auto", at: daysAgo(1), tasks: 1 } }), NOW).headline?.source,
    ).toBe("note");
  });
});
