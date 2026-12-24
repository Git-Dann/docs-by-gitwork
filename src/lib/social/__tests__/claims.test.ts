import { describe, expect, it } from "vitest";
import type { SocialArt } from "@/types/social";
import { claimsIn } from "../claims";
import { GITWORK_PROFILE } from "../house";

const facts = GITWORK_PROFILE.facts;
const art = (o: Partial<SocialArt> = {}): SocialArt => ({ kind: "say", brand: "house", tone: 0, head: "Ready?", items: [], ...o });
const said = (text: string, slide = art(), f = facts) => claimsIn({ text, comment: "", slides: [slide] }, f).map((c) => c.said);

describe("what a post says that its facts don't (§472)", () => {
  it("catches the short end of a range, in words, numbers or the picture", () => {
    expect(claimsIn({ text: "Hello", comment: "", slides: [art({ head: "How long to a real MVP?", items: ["4 weeks.", "Fixed price."] })] }, facts)).toEqual([{ said: "4 weeks", facts: "4 to 6 weeks" }]);
    expect(said("Your MVP, live in four weeks.")).toEqual(["4 weeks"]);
    expect(said("Typically two to four weeks. An MVP takes 4 to 6 weeks.")).toEqual([]);
  });

  it("catches a price, share or count nobody gave it", () => {
    expect(said("From £4,995. Not £3,000.")).toEqual(["£3,000"]);
    expect(said("AI builds the first 80%. The last 20% is on you. 93% never ship.")).toEqual(["93%"]);
    expect(said("We've shipped 50 apps for one client.")).toEqual(["50 apps"]);
  });

  it("catches a story put in someone's mouth, unless they told it", () => {
    expect(said("Heard that a lot lately.\n\nWe've seen the same pattern.")).toEqual(["Heard that", "We've seen"]);
    expect(said("A founder told me it was done.", art(), "Last week a founder told me it was done.")).toEqual([]);
  });

  it("leaves a picture's made-up phone alerts and its 80% alone", () => {
    expect(said("Hi", art({ kind: "alerts", items: ["03:12", "Day 8", "Bank: £49 taken from 12 customers"] }), "")).toEqual([]);
    expect(said("Hi", art({ kind: "eighty", items: ["80%", "Testing"] }), "")).toEqual([]);
  });

  it("finds nothing to question in the house facts themselves", () => expect(said(facts)).toEqual([]));
});
