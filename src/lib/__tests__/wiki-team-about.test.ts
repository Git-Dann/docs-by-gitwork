import { describe, expect, it } from "vitest";
import { aboutCutPoints, aboutUpTo } from "@/lib/wiki-team-profile";

describe("cutting a long About to fit the Team pop-up (§388)", () => {
  const text = "I founded Gitwork in 2020, after years in agencies.\n\nWe build apps — and keep them running.";

  it("cuts only after a whole word", () => {
    const cuts = aboutCutPoints(text);
    for (const c of cuts) expect(text[c] === undefined || /\s/.test(text[c])).toBe(true);
    expect(cuts.at(-1)).toBe(text.length);
  });

  it("returns the whole About, without a trailing ellipsis, when nothing is left off", () => {
    expect(aboutUpTo(`${text}\n`, text.length)).toBe(text);
  });

  it("ends a cut with … and no dangling comma or dash", () => {
    expect(aboutUpTo(text, text.indexOf(",") + 1)).toBe("I founded Gitwork in 2020…");
    expect(aboutUpTo(text, text.indexOf("—") + 1)).toBe("I founded Gitwork in 2020, after years in agencies.\n\nWe build apps…");
  });
});
