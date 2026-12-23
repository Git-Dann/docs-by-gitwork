import { describe, expect, it } from "vitest";
import { meetingOpenTo } from "@/server/meetings";

/** §430: a Foundry OS recording is its owner's, even once filed under a client. */
describe("meetingOpenTo", () => {
  it("lets anyone with access open or move a Google Meet meeting", () => {
    expect(meetingOpenTo({ source: "GOOGLE_MEET", ownerUserId: "ann" }, "bob")).toBe(true);
    expect(meetingOpenTo({ source: "GOOGLE_MEET", ownerUserId: null }, null)).toBe(true);
  });

  it("keeps a Foundry OS recording to its owner", () => {
    expect(meetingOpenTo({ source: "FOUNDRY_OS", ownerUserId: "ann" }, "ann")).toBe(true);
    expect(meetingOpenTo({ source: "FOUNDRY_OS", ownerUserId: "ann" }, "bob")).toBe(false);
    // No asker (a channel answer) and no owner both refuse.
    expect(meetingOpenTo({ source: "FOUNDRY_OS", ownerUserId: "ann" }, null)).toBe(false);
    expect(meetingOpenTo({ source: "FOUNDRY_OS", ownerUserId: null }, null)).toBe(false);
  });
});
