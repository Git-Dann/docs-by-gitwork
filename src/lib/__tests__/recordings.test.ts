import { describe, expect, it } from "vitest";
import { clock, filterRecordings, recordingState } from "@/lib/recordings";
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

  it("filters by filed or private, and searches title, summary and client together", () => {
    const rows = [row("Kick-off", { client: { id: "c", name: "Northwind", slug: "northwind" } }), row("Shopping", { summary: "Milk and eggs" })];
    expect(filterRecordings(rows, "filed", "").map((r) => r.id)).toEqual(["Kick-off"]);
    expect(filterRecordings(rows, "unfiled", "").map((r) => r.id)).toEqual(["Shopping"]);
    expect(filterRecordings(rows, "all", "north kick").map((r) => r.id)).toEqual(["Kick-off"]);
    expect(filterRecordings(rows, "all", "eggs").map((r) => r.id)).toEqual(["Shopping"]);
  });
});
