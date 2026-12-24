import { describe, expect, it } from "vitest";
import { GITWORK_PROFILE, EMPTY_PROFILE } from "@/lib/social/house";
import { startProfile } from "../start-here";

describe("the three questions (§471)", () => {
  it("puts what someone said above the business's own facts, and keeps the rest", () => {
    const p = startProfile(GITWORK_PROFILE, { role: " Designer ", about: " I draw icons. ", topics: ["How I work"] });
    expect(p.facts.startsWith("I draw icons.\n")).toBe(true);
    expect(p.facts).toContain(GITWORK_PROFILE.facts);
    expect(p).toMatchObject({ role: "Designer", topics: ["How I work"], link: GITWORK_PROFILE.link, days: GITWORK_PROFILE.days });
  });

  it("leaves no blank line when they skip a question, or the business has no facts", () => {
    expect(startProfile(GITWORK_PROFILE, { role: "", about: "", topics: [] }).facts).toBe(GITWORK_PROFILE.facts);
    expect(startProfile(EMPTY_PROFILE, { role: "", about: "I draw icons.", topics: [] }).facts).toBe("I draw icons.");
  });
});
