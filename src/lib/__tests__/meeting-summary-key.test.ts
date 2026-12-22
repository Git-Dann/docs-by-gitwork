/** One cached dashboard meeting summary for everyone on the call (§430). */
import { describe, expect, it } from "vitest";
import { meetingSummaryInputsHash } from "../meeting-summary-key";

const base = { eventTitle: "Weekly", channelIds: ["C2", "C1"], model: "haiku" };

describe("meetingSummaryInputsHash", () => {
  it("is the same for two people on the call, each missing from their own attendee list", () => {
    const dan = meetingSummaryInputsHash({ ...base, eventDate: "2026-12-22T10:00:00Z", attendees: ["Luke@client.com"], viewerEmail: "dan@gitwork.co.uk" });
    const luke = meetingSummaryInputsHash({ ...base, eventDate: "2026-12-22T10:00:00Z", attendees: ["dan@gitwork.co.uk"], viewerEmail: "luke@client.com" });
    expect(dan).toBe(luke);
  });

  it("is the same whatever timezone the start is written in", () => {
    const people = { attendees: ["a@x.com"], viewerEmail: "b@x.com" };
    expect(meetingSummaryInputsHash({ ...base, ...people, eventDate: "2026-12-22T10:00:00Z" })).toBe(
      meetingSummaryInputsHash({ ...base, ...people, eventDate: "2026-12-22T11:00:00+01:00" }),
    );
  });

  it("still changes when the meeting does", () => {
    const a = meetingSummaryInputsHash({ ...base, eventDate: "2026-12-22T10:00:00Z", attendees: ["a@x.com"] });
    expect(meetingSummaryInputsHash({ ...base, eventDate: "2026-12-22T11:00:00Z", attendees: ["a@x.com"] })).not.toBe(a);
    expect(meetingSummaryInputsHash({ ...base, eventDate: "2026-12-22T10:00:00Z", attendees: ["a@x.com", "c@x.com"] })).not.toBe(a);
    expect(meetingSummaryInputsHash({ ...base, eventTitle: "Other", eventDate: "2026-12-22T10:00:00Z", attendees: ["a@x.com"] })).not.toBe(a);
  });
});
