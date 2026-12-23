import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { GITWORK_TONES, tonesFrom } from "../brand";
import { carouselFrom, partsOfPost } from "../carousel";
import { cleanPost, fillLink, namesIn, noDashes, strangersIn, type CleanOptions } from "../clean";
import { nextPostingDates } from "../dates";
import { parseDrafts } from "../drafts";
import { fromPrice, GITWORK_PROFILE } from "../house";
import { coversFor, MAX_SLIDES, SCENE_KINDS, scene, writerCovers } from "../scenes";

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
