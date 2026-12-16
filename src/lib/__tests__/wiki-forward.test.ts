import { describe, expect, it } from "vitest";
import { wikiForwardTarget } from "@/lib/wiki-forward";

describe("/wiki/<client> forwards the team to Portal (§384)", () => {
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
