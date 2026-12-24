import { describe, expect, it } from "vitest";
import { clock, filterRecordings, recordingState, wordsAt } from "@/lib/recordings";
import type { RecordingRow } from "@/types/recordings";

const row = (id: string, over: Partial<RecordingRow> = {}): RecordingRow => ({ id, title: id, startedAt: null, durationMs: null, status: "SUMMARISED", summary: null, client: null, ...over });

describe("a phone recording in words (§449)", () => {
  it("says where to look when there's no transcript, and why a summary failed", () => {
    expect(recordingState("AWAITING_TRANSCRIPT").detail).toMatch(/Transcript card/);
    expect(recordingState("ERROR", "AI is off for this workspace.").detail).toBe("AI is off for this workspace.");
    expect(recordingState("SUMMARISED").detail).toBeNull();
  });

  it("reads seconds as a clock", () => {
    expect([42, 725.9, 3800].map(clock)).toEqual(["0:42", "12:05", "1:03:20"]);
  });

  it("finds what was being said at a bookmark, even well into a long stretch (§492)", () => {
    const short = [{ text: "Let's begin.", startTime: 2, endTime: 4 }, { text: "Friday, then.", startTime: 8, endTime: 10 }];
    expect([0.5, 3, 9.5, 40].map((at) => wordsAt(short, at))).toEqual([null, "Let's begin.", "Friday, then.", null]);
    expect(wordsAt([], 3)).toBeNull();
    // Ten sentences of the same length over 100 seconds: 75 seconds in is the eighth.
    const long = [{ text: Array.from({ length: 10 }, (_, i) => `Sentence number ${i} says something worth keeping.`).join(" "), startTime: 0, endTime: 100 }];
    expect(wordsAt(long, 75)).toMatch(/^…Sentence number 7 /);
    expect(wordsAt(long, 0)).toMatch(/^Sentence number 0 .*…$/);
    expect(wordsAt(long, 100)).toBe("…Sentence number 9 says something worth keeping.");
    // No full stops at all still lands near the moment.
    const run = [{ text: Array.from({ length: 200 }, (_, i) => `w${i}`).join(" "), startTime: 0, endTime: 100 }];
    expect(wordsAt(run, 50)).toMatch(/^…w\d+ .*\bw105\b/);
  });

  it("filters by filed or private, and searches title, summary and client together", () => {
    const rows = [row("Kick-off", { client: { id: "c", name: "Northwind", slug: "northwind" } }), row("Shopping", { summary: "Milk and eggs" })];
    expect(filterRecordings(rows, "filed", "").map((r) => r.id)).toEqual(["Kick-off"]);
    expect(filterRecordings(rows, "unfiled", "").map((r) => r.id)).toEqual(["Shopping"]);
    expect(filterRecordings(rows, "all", "north kick").map((r) => r.id)).toEqual(["Kick-off"]);
    expect(filterRecordings(rows, "all", "eggs").map((r) => r.id)).toEqual(["Shopping"]);
  });
});
