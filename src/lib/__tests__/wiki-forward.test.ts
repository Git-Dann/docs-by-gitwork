import { describe, expect, it } from "vitest";
import {
  carriedHash,
  cleanDeepLink,
  deepLinkQuery,
  nextWikiSlug,
  wikiForwardTarget,
  wikiPageLink,
  wikiSectionLink,
  wikiShareTarget,
  wikiSignInTarget,
} from "@/lib/wiki-forward";

describe("/wiki/<client> forwards the team to Portal (§385)", () => {
  it("sends a signed-in person to the client's wiki, on the section asked for", () => {
    expect(wikiForwardTarget("campfire", "pages", true)).toBe("/app/portal/campfire/wiki#pages");
    expect(wikiForwardTarget("pollen-iq", null, true)).toBe("/app/portal/pollen-iq/wiki");
    expect(wikiForwardTarget("Nomos", "Team", true)).toBe("/app/portal/nomos/wiki#team");
  });

  it("is a 404 for anyone signed out, so no client name is confirmed", () => {
    expect(wikiForwardTarget("campfire", "pages", false)).toBeNull();
  });

  it("refuses anything that isn't a slug, and drops a section that isn't one", () => {
    expect(wikiForwardTarget("../app/settings", null, true)).toBeNull();
    expect(wikiForwardTarget("camp fire", null, true)).toBeNull();
    expect(wikiForwardTarget("-campfire", null, true)).toBeNull();
    expect(wikiForwardTarget("campfire", "pages\"><script>", true)).toBe("/app/portal/campfire/wiki");
    expect(wikiForwardTarget("campfire", "#pages", true)).toBe("/app/portal/campfire/wiki");
  });
});

describe("one link for the team and the client, down to a page and a heading (§399)", () => {
  it("carries the page and heading to Portal for a Gitwork login", () => {
    expect(wikiForwardTarget("wedge", "pages", true, { page: "cmabc123", at: "2-which-rounds-are-checked" })).toBe(
      "/app/portal/wedge/wiki?page=cmabc123&at=2-which-rounds-are-checked#pages",
    );
  });

  it("builds the link Copy link gives, with no share token in it", () => {
    expect(wikiPageLink("https://foundry.gitwork.co.uk", "wedge", "cmabc123")).toBe(
      "https://foundry.gitwork.co.uk/wiki/wedge?section=pages&page=cmabc123",
    );
    expect(wikiPageLink("", "wedge", "cmabc123", "faqs")).toBe("/wiki/wedge?section=pages&page=cmabc123&at=faqs");
    expect(wikiSectionLink("", "wedge", "board")).toBe("/wiki/wedge?section=board");
    expect(wikiSectionLink("", "wedge", "dashboard")).toBe("/wiki/wedge");
  });

  it("sends a client user to their own copy, and anyone else to sign in and back", () => {
    expect(wikiShareTarget("wedge", "tok_1", { section: "pages", page: "p1", at: "faqs" })).toBe(
      "/wiki/wedge/tok_1?section=pages&page=p1&at=faqs",
    );
    expect(wikiSignInTarget("wedge", { section: "board" })).toBe(`/portal/login?next=${encodeURIComponent("/wiki/wedge?section=board")}`);
  });

  it("drops anything that isn't the right shape", () => {
    expect(cleanDeepLink({ section: "pages", page: "p1\"><x", at: "faqs" })).toEqual({ section: "pages", page: null, at: null });
    expect(cleanDeepLink({ section: "board", at: "faqs" })).toEqual({ section: "board", page: null, at: null });
    expect(deepLinkQuery({ section: "Pages", page: "p1", at: "Not An Anchor!" })).toBe("?section=pages&page=p1");
    expect(deepLinkQuery({})).toBe("");
  });

  it("reads the client from a sign-in's next, in both shapes", () => {
    expect(nextWikiSlug("/wiki/wedge/tok_1?section=pages")).toBe("wedge");
    expect(nextWikiSlug("/wiki/wedge?section=pages")).toBe("wedge");
    expect(nextWikiSlug("/wiki/wedge")).toBe("wedge");
    expect(nextWikiSlug("/app/portal/wedge")).toBeNull();
  });

  it("carries only a section's name through the team's sign-in", () => {
    expect(carriedHash("#pages")).toBe("#pages");
    expect(carriedHash("#course-requests")).toBe("#course-requests");
    expect(carriedHash("#x\"><script>")).toBe("");
    expect(carriedHash("")).toBe("");
  });
});
