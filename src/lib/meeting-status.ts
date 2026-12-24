import type { ScribeMeeting } from "@/lib/api";

/**
 * A meeting's notes state, in words someone can act on. ERROR is only ever set after the notes
 * were read and stored (src/server/meetings.ts summariseMeeting): it means the AI summary failed,
 * not that Drive couldn't be read, so it says "Summary failed" and gives the stored reason.
 * (It said "Couldn't read" until Nov 2026, which sent people looking at Drive.)
 */
export function meetingStatusChip(
  status: ScribeMeeting["status"],
  reason?: string | null,
  source?: ScribeMeeting["source"],
): { label: string; cls: string; title: string; working?: boolean } {
  const phone = source === "FOUNDRY_OS";
  switch (status) {
    case "SUMMARISED":
      return { label: "Ready", cls: "bg-emerald-50 text-emerald-700", title: "Notes are summarised and ready to read." };
    case "TRANSCRIBED":
      return { label: "Summarising", cls: "bg-amber-50 text-amber-700", title: "Notes found; the summary is being written.", working: true };
    case "AWAITING_TRANSCRIPT":
      return {
        label: "Not ready yet",
        cls: "bg-[var(--surface-1)] text-[var(--text-3)]",
        title: phone ? "The phone it was recorded on hasn't sent its transcript yet." : "Google Meet hasn't saved the notes yet. They usually appear a few minutes after the call.",
      };
    case "ERROR":
      return {
        label: "Summary failed",
        cls: "bg-amber-50 text-amber-700",
        title: phone
          ? `${reason?.trim() || "The AI summary couldn't be written."} Whoever recorded it can try again from Recordings.`
          : `${reason?.trim() || "The notes were read, but the AI summary couldn't be written."} Retry summarises the saved notes again; Scribe also retries on its own.`,
      };
    default:
      return { label: "No notes", cls: "bg-[var(--surface-1)] text-[var(--text-3)]", title: phone ? "Nothing was said, or there was nothing to write down." : "No Gemini notes were saved for this call." };
  }
}

/** What a phone recording is called on a client's page. A recorded video call is a meeting, whatever app it was in. */
export function recordedLabel(mode: string | null | undefined): string {
  switch (mode) {
    case "VOICE_NOTE":
    case null:
    case undefined:
      return "Voice note";
    case "MEETING":
      return "Recorded meeting";
    case "INTERVIEW":
      return "Interview";
    default:
      return "Recording";
  }
}
