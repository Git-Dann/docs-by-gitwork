/** Words for a phone recording (§449). Pure, so the wording is tested without rendering. */

import type { RecordingRow, RecordingStatus } from "@/types/recordings";

export type RecordingState = { label: string; tone: "success" | "warning" | "neutral"; working?: boolean; detail: string | null };

/** Where a recording has got to, and what to do about it when it's stuck. */
export function recordingState(status: RecordingStatus, reason?: string | null): RecordingState {
  switch (status) {
    case "SUMMARISED":
      return { label: "Ready", tone: "success", detail: null };
    case "TRANSCRIBED":
      return { label: "Writing summary", tone: "warning", working: true, detail: "The transcript is here. The summary is being written." };
    case "AWAITING_TRANSCRIPT":
      return {
        label: "No transcript yet",
        tone: "neutral",
        detail: "The audio is here, but the phone hasn't sent its transcript. Open the recording in the phone app: its Transcript card says what it's waiting for.",
      };
    case "ERROR":
      return { label: "Summary failed", tone: "warning", detail: reason?.trim() || "The summary couldn't be written." };
    default:
      return { label: "Nothing heard", tone: "neutral", detail: "No words were found in this recording." };
  }
}

/** 0:42, 12:05, 1:03:20. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export type RecordingFilter = "all" | "filed" | "unfiled";

export function filterRecordings(rows: RecordingRow[], filter: RecordingFilter, query: string): RecordingRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (filter === "filed" && !r.client) return false;
    if (filter === "unfiled" && r.client) return false;
    const hay = `${r.title} ${r.summary ?? ""} ${r.client?.name ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
