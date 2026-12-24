import { describe, expect, it, vi } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { GITWORK_TONES, tonesFrom } from "../brand";
import { carouselFrom, partsOfPost } from "../carousel";
import { cleanPost, fillLink, namesIn, noDashes, strangersIn, type CleanOptions } from "../clean";
import { dueWords, nextPostingDates, nextUp } from "../dates";
import { draftStore, parseDrafts, type SocialDraft } from "../drafts";
import { feedOpening, FEED_CUT } from "../feed";
import { inTurn } from "../in-turn";
import { headWords, retype, toggleWord } from "../headline";
import { fromPrice, GITWORK_PROFILE } from "../house";
import { coversFor, MAX_ITEMS, MAX_SLIDES, SCENE_KINDS, scene, writerCovers } from "../scenes";

const cover = { kind: "say" as const, brand: "acme", tone: 2, head: "Is it *done*?", items: ["No.", "Nearly.", ""] };

describe("a carousel is cut from the post itself", () => {
  const listed = `Your app works.\n\nHere's what's left:\n\n→ Auth that holds up when real people use it\n→ Payments: tested with real money\n→ Someone to call when it breaks\n\nWhich one is keeping you up?\n\n#One #Two #Three`;

  it("one page per list line, with the question last and no hashtags", () => {
    const { points, close } = partsOfPost(listed);
    expect(points.map((p) => p.head)).toEqual(["Auth that holds up when real people use it", "Payments", "Someone to call when it breaks"]);
    expect(points[1].body).toBe("Tested with real money");
    expect(close).toBe("Which one is keeping you up?");
  });

  it("falls back to paragraphs when there's no list", () => {
    const { points } = partsOfPost("Hook.\n\nFirst thing. It matters because of this.\n\nSecond thing. So does that.\n\nAgree?");
    expect(points).toEqual([
      { head: "First thing", body: "It matters because of this." },
      { head: "Second thing", body: "So does that." },
    ]);
  });

  it("keeps the cover, its brand and background, and never passes LinkedIn's sensible length", () => {
    const pages = carouselFrom(cover, `Hook.\n\n${Array.from({ length: 30 }, (_, i) => `- Point number ${i}`).join("\n")}\n\nAgree?`);
    expect(pages[0]).toBe(cover);
    expect(pages).toHaveLength(MAX_SLIDES);
    expect(pages.at(-1)).toMatchObject({ kind: "close", head: "Agree?" });
    expect(pages.every((p) => p.brand === "acme" && p.tone === 2)).toBe(true);
  });

  it("gives an empty post something to fill in", () => {
    expect(carouselFrom(cover, "").map((p) => p.kind)).toEqual(["say", "point", "close"]);
  });
});

describe("what the writer returns is tidied, not trusted", () => {
  const opts: CleanOptions = { covers: writerCovers([], false), brands: ["house", "acme"], link: "https://example.com", photo: null, carousel: false };
  const text = "A post that is long enough to count — and says something useful to a reader.";
  const post = (art: object, rest: object = {}, o: Partial<CleanOptions> = {}) => cleanPost({ text, comment: "More here: [link]", art, ...rest }, { ...opts, ...o });

  it("takes out dashes and fills the link", () => {
    const p = post({ kind: "say", brand: "house", tone: 1, head: "Hi – there", items: [] })!;
    expect(p.text).not.toMatch(/[—–]/);
    expect(p.comment).toBe("More here: https://example.com");
    expect(p.slides[0].head).toBe("Hi, there");
    expect(noDashes("→ one\n→ two")).toBe("→ one\n→ two");
    expect(fillLink("Read it (your link here)", "")).toBe("Read it");
  });

  it("refuses a picture or brand this person doesn't have", () => {
    const p = post({ kind: "rain", brand: "someone-else", tone: 7, head: "x", items: [] })!;
    expect(p.slides[0]).toMatchObject({ kind: "say", brand: "house", tone: 1 });
    expect(post({ kind: "photo", brand: "house", tone: 0, head: "x", items: [] })!.slides[0].kind).toBe("say");
  });

  it("returns nothing rather than half a post", () => {
    expect(cleanPost(null, opts)).toBeNull();
    expect(cleanPost({ text: "short", art: {} }, opts)).toBeNull();
    expect(cleanPost({ text }, opts)).toBeNull();
  });

  it("builds a carousel only when asked, and only from pages that say something", () => {
    const pages = [{ head: "One", body: "a" }, { head: "" }, "junk", { head: "Two" }];
    const art = { kind: "say", brand: "acme", tone: 2, head: "x", items: [] };
    expect(post(art, { pages })!.slides).toHaveLength(1);
    const c = post(art, { pages, close: "Agree?" }, { carousel: true })!;
    expect(c.carousel).toBe(true);
    expect(c.slides.map((s) => s.kind)).toEqual(["say", "point", "point", "close"]);
    expect(post(art, { pages: [] }, { carousel: true })!.carousel).toBe(false);
  });

  it("flags a client named anywhere in it, as a whole word", () => {
    const names = ["Ace", "Beta Homes", ""];
    expect(namesIn("We made a place for this", names)).toEqual([]);
    expect(namesIn("Ace went live", names)).toEqual(["Ace"]);
    const p = post({ kind: "say", brand: "house", tone: 0, head: "Beta Homes", items: [] }, {}, { clientNames: names })!;
    expect(p.check).toContain("Beta Homes");
  });

  it("spots a name nothing vouched for, and leaves ordinary capitals alone (§446)", () => {
    const facts = "Acme Desk builds a claim from the job card. It works with your DMS.";
    expect(strangersIn("\"Who's got the update on that Zephyr claim?\"\n\nThey rang Orbit's office.", facts)).toEqual(["Zephyr", "Orbit"]);
    expect(strangersIn("Ask *Zephyr*, or the *Orbit* team, on day one", facts)).toEqual(["Zephyr", "Orbit"]);
    expect(strangersIn("With Acme Desk it's done by Monday, and I mean it. Your DMS stays.\n\n#Trade #Zephyr", facts)).toEqual([]);
  });

  it("doesn't print the big number twice (§472)", () => {
    const head = (h: string) => post({ kind: "eighty", brand: "house", tone: 0, head: h, items: ["80%", "Testing"] }, {}, { covers: ["say", "eighty"] })!.slides[0].head;
    expect(head("*80%*.")).toBe("What's *still missing*?");
    expect(head("Nearly *there*")).toBe("Nearly *there*");
  });

  it("never shows a from price as a flat one", () => {
    expect(fromPrice("£4,995")).toBe("From £4,995");
    expect(fromPrice("from £4,995")).toBe("from £4,995");
    expect(fromPrice("saved £495")).toBe("saved £495");
  });
});

describe("a brand's three backgrounds can always be read", () => {
  const cases: [string, { primary: string; accent: string; palette: string[] }][] = [
    ["navy", { primary: "#0A1932", accent: "#1A3A5C", palette: ["#2D527A", "#60A5FA", "#F8FAFC"] }],
    ["green and gold", { primary: "#2C513E", accent: "#D6C287", palette: ["#13241B", "#1E3A2B", "#355E49", "#FBF7EA"] }],
    ["yellow", { primary: "#FFD400", accent: "#FFD400", palette: [] }],
    ["black and white", { primary: "#000000", accent: "#FFFFFF", palette: ["#777777"] }],
    ["red", { primary: "#E11D48", accent: "#FDE68A", palette: ["#FFFFFF"] }],
    ["nothing usable", { primary: "tomato", accent: "", palette: ["var(--x)"] }],
  ];
  it.each([["Gitwork", GITWORK_TONES] as const, ...cases.map(([n, c]) => [n, tonesFrom(c)] as const)])("%s", (_n, tones) => {
    for (const t of tones) {
      expect(contrastRatio(t.ink, t.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.pop, t.bg)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(tones[0].bg, "#FFFFFF")).toBeGreaterThan(contrastRatio(tones[2].bg, "#FFFFFF"));
  });
});

describe("pictures", () => {
  it("packs and photos have to be switched on or added", () => {
    expect(coversFor([], false)).not.toContain("rain");
    expect(coversFor(["trade"], false)).toContain("rain");
    expect(coversFor([], false)).not.toContain("photo");
    expect(coversFor([], true)).toContain("photo");
    expect(coversFor([], true)).not.toContain("point");
  });
  it("every picture the writer can pick tells it what to write", () => {
    for (const k of writerCovers(["trade", "launches"], true)) expect(scene(k).brief).toBeTruthy();
    expect(SCENE_KINDS).toContain("close");
  });
});

describe("dates and drafts", () => {
  it("goes on the next free posting days", () => {
    expect(nextPostingDates("2026-12-23", [2, 4], ["2026-12-24"], 2)).toEqual(["2026-12-29", "2026-12-31"]);
    expect(nextPostingDates("2026-12-25", [], [], 1)).toEqual(["2026-12-28"]);
  });
  it("ignores stored drafts it can't use", () => {
    const good = { key: "a", text: "x", comment: "", slides: [cover] };
    expect(parseDrafts(JSON.stringify([good, { key: "b" }, { ...good, slides: [{ kind: "gone", head: "", items: [] }] }, null]))).toEqual([good]);
    expect(parseDrafts("{nope")).toEqual([]);
    expect(parseDrafts(null)).toEqual([]);
  });
});

it("the built-in Gitwork facts name no client and no person (this repo is public)", () => {
  expect(GITWORK_PROFILE.brands).toEqual([]);
  expect(JSON.stringify(GITWORK_PROFILE)).not.toMatch(/AfterDesk|Leisure|Hitch|Wedge|Fellas|Ace Grading|Steve|Harry/i);
});

describe("what to post next (§451)", () => {
  const p = (id: string, date: string | null, postedAt: string | null = null) => ({ id, date, postedAt });
  const today = "2027-01-06";

  it("today's first, then the last one missed, then the next one coming, then one with no day", () => {
    const all = [p("undated", null), p("done", today, "2027-01-06T09:00:00Z"), p("old", "2026-12-01"), p("missed", "2027-01-05"), p("next", "2027-01-07"), p("later", "2027-01-08")];
    expect(nextUp([...all, p("today", today)], today)?.id).toBe("today");
    expect(nextUp(all, today)?.id).toBe("missed");
    expect(nextUp([all[0], all[1], all[5], all[4]], today)?.id).toBe("next");
    expect(nextUp([all[0], all[1]], today)?.id).toBe("undated");
    expect(nextUp([all[1]], today)).toBeNull();
  });

  it("says the day the way a person would", () => {
    expect(dueWords(today, today)).toEqual({ label: "Today", state: "today" });
    expect(dueWords("2027-01-07", today)).toEqual({ label: "Tomorrow", state: "ahead" });
    expect(dueWords("2027-01-05", today)).toEqual({ label: "Was due Tue 5 Jan", state: "late" });
    expect(dueWords("2027-01-12", today).label).toBe("Tue 12 Jan");
    expect(dueWords("2027-01-01", "2026-12-31").label).toBe("Tomorrow");
    expect(dueWords(null, today).state).toBe("none");
  });
});

describe("colouring a headline without typing stars (§451)", () => {
  it("reads which words are coloured, punctuation and all", () => {
    expect(headWords("Is it *really done*?").map((w) => w.on)).toEqual([false, false, true, true]);
  });

  it("colours and clears a word, joining neighbours into one run", () => {
    expect(toggleWord("One big idea", 1)).toBe("One *big* idea");
    expect(toggleWord("One *big* idea", 2)).toBe("One *big idea*");
    expect(toggleWord("One *big idea*", 1)).toBe("One big *idea*");
  });

  it("keeps the colour on its word while someone types round it", () => {
    expect(retype("One *big* idea", "Only one *big idea")).toBe("Only one *big* idea");
    expect(retype("One *big* idea", "One big idea now")).toBe("One *big* idea now");
    expect(retype("One *big* idea", "One bigger idea")).toBe("One *bigger* idea");
    expect(retype("One *big* idea", "One big idea ")).toBe("One *big* idea ");
    expect(retype("*All*", "")).toBe("");
  });
});

describe("saves land in the order they were made (§451)", () => {
  it("holds a quick second save until a slow first one is in, and other posts don't wait", async () => {
    const turn = inTurn();
    const landed: string[] = [];
    const save = (name: string, ms: number, fail = false) => () =>
      new Promise<void>((ok, no) => setTimeout(() => (landed.push(name), fail ? no(new Error(name)) : ok()), ms));
    const first = turn("a", save("a-old", 30, true));
    const second = turn("a", save("a-new", 0));
    const other = turn("b", save("b", 5));
    await expect(first).rejects.toThrow("a-old");
    await Promise.all([second, other]);
    expect(landed).toEqual(["b", "a-old", "a-new"]);
  });
});

describe("what shows in the feed before more (§451)", () => {
  it("stops after three lines, blank ones included", () => {
    expect(feedOpening("One.\n\nTwo.\n\nThree.")).toEqual({ text: "One.\n\nTwo.", cut: true });
    expect(feedOpening("Short.")).toEqual({ text: "Short.", cut: false });
  });

  it("cuts a long line at a word", () => {
    const got = feedOpening("word ".repeat(80));
    expect(got.cut).toBe(true);
    expect(got.text.length).toBeLessThanOrEqual(FEED_CUT);
    expect(got.text.endsWith("word")).toBe(true);
  });
});

describe("trying a picture by hand (§451)", () => {
  it("every picture has words to start with, that it would accept back", () => {
    for (const kind of SCENE_KINDS) {
      const s = { kind, ...scene(kind) };
      if (s.inside) continue;
      expect(s.sample.length, s.kind).toBeLessThanOrEqual(MAX_ITEMS);
      if (s.lines) expect(s.sample.length, s.kind).toBeGreaterThan(0);
      for (const line of s.sample) expect(line.length, s.kind).toBeLessThanOrEqual(200);
    }
  });
});

describe("draft store", () => {
  const draft = (key: string): SocialDraft => ({ key, date: null, about: "", strength: "", text: key, comment: "", check: "", carousel: false, slides: [{ kind: "say", brand: "house", tone: 0, head: "Hi", items: [] }] });

  it("keeps a draft that arrives after someone has moved on, and picks up another tab's", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    try {
      const store = draftStore("t1");
      const heard = vi.fn();
      const stop = store.subscribe(heard);
      store.set(() => [draft("a")]);
      stop();
      store.set((d) => [draft("b"), ...d]);
      expect(heard).toHaveBeenCalledTimes(1);
      expect(draftStore("t1").get().map((d) => d.key)).toEqual(["b", "a"]);

      // Not written yet, so another tab's list can't replace it.
      kept.set("t1", JSON.stringify([draft("c")]));
      store.reload();
      expect(store.get()).toHaveLength(2);
      store.flush();
      expect(parseDrafts(kept.get("t1") ?? null).map((d) => d.key)).toEqual(["b", "a"]);

      kept.set("t1", JSON.stringify([draft("c")]));
      store.reload();
      expect(store.get().map((d) => d.key)).toEqual(["c"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says when the browser won't keep them", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => {} });
    try {
      const store = draftStore("t2");
      store.set(() => [draft("a")]);
      store.flush();
      expect(store.lost()).toBe(true);
      expect(store.get()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("cleans a post full of tabs quickly", () => {
  const t = performance.now();
  expect(noDashes("a — b – c")).toBe("a, b, c");
  noDashes("\t".repeat(60_000));
  expect(performance.now() - t).toBeLessThan(500);
});
