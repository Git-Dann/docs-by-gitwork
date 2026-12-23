/** Naming the voices in a transcript (§465). */
import { describe, expect, it } from "vitest";
import { labelChanges, namedSince, nameVoices, swapLabels, voiceOf, voices } from "@/lib/speakers";

const lines = [
  { speaker: "Speaker 1", voice: "SPEAKER_01", text: "Hello" },
  { speaker: "Speaker 2", voice: "SPEAKER_00", text: "Hi" },
  { speaker: "Speaker 1", voice: "SPEAKER_01", text: "Right" },
];

describe("naming voices", () => {
  it("names every line of a voice, and an empty name puts the number back", () => {
    const named = nameVoices(lines, { SPEAKER_01: " Sam " });
    expect(named.map((l) => l.speaker)).toEqual(["Sam", "Speaker 2", "Sam"]);
    expect(nameVoices(named, { SPEAKER_01: "" }).map((l) => l.speaker)).toEqual(["Speaker 1", "Speaker 2", "Speaker 1"]);
  });

  it("two voices given one name can still be told apart and undone", () => {
    const both = nameVoices(lines, { SPEAKER_01: "Sam", SPEAKER_00: "Sam" });
    expect(voices(both).map((v) => v.voice)).toEqual(["SPEAKER_01", "SPEAKER_00"]);
    expect(nameVoices(both, { SPEAKER_00: "" }).map((l) => l.speaker)).toEqual(["Sam", "Speaker 2", "Sam"]);
  });

  it("reads the voice back from an older transcript's label", () => {
    expect(voiceOf({ speaker: "Speaker 3" })).toBe("SPEAKER_02");
    expect(nameVoices([{ speaker: "Speaker 1" }, { speaker: "Speaker 2" }], { SPEAKER_01: "Alex" }).map((l) => l.speaker)).toEqual(["Speaker 1", "Alex"]);
  });

  it("ignores a voice that isn't there, and names that shadow object keys", () => {
    expect(nameVoices(lines, { SPEAKER_09: "Nobody" }).map((l) => l.speaker)).toEqual(lines.map((l) => l.speaker));
    expect(nameVoices([{ speaker: "constructor" }], {})[0].speaker).toBe("constructor");
  });

  it("knows which labels have names now", () => {
    expect([...namedSince(nameVoices(lines, { SPEAKER_00: "Alex" }))]).toEqual([["Speaker 2", "Alex"]]);
  });
});

describe("changing the notes to match", () => {
  it("swaps whole labels everywhere, and never inside a longer number", () => {
    const changes = labelChanges(lines, nameVoices(lines, { SPEAKER_01: "Sam $& Co" }));
    expect(swapLabels({ a: "Speaker 1 met Speaker 12", b: [{ who: "Speaker 1" }], n: 3, x: null }, changes)).toEqual({ a: "Sam $& Co met Speaker 12", b: [{ who: "Sam $& Co" }], n: 3, x: null });
  });

  it("changes nothing once a voice already had a name", () => {
    const named = nameVoices(lines, { SPEAKER_01: "Sam" });
    expect(labelChanges(named, nameVoices(named, { SPEAKER_01: "Alex" })).size).toBe(0);
  });
});
