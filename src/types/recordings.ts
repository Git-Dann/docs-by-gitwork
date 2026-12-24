/** The Recordings page's shapes (§449), as /api/recordings sends them. */

export type RecordingStatus = "AWAITING_TRANSCRIPT" | "TRANSCRIBED" | "SUMMARISED" | "NO_TRANSCRIPT" | "ERROR";

export interface FilingClient {
  id: string;
  name: string;
  slug: string;
}

export interface RecordingRow {
  id: string;
  title: string;
  startedAt: string | null;
  durationMs: number | null;
  status: RecordingStatus;
  summary: string | null;
  client: FilingClient | null;
}

export interface RecordingAction {
  id: string;
  title: string;
  text: string;
  owner: string | null;
  dueDate: string | null;
  done: boolean;
}

export interface RecordingDetail extends RecordingRow {
  summaryError: string | null;
  decisions: string[] | null;
  analysis: {
    people?: { name: string; role?: string | null }[];
    dates?: { date?: string | null; text: string; what: string }[];
    followUps?: { text: string }[];
    openQuestions?: { text: string }[];
  } | null;
  /** Times in seconds from the start. */
  transcriptData: { speaker: string; voice?: string; text: string; startTime: number; endTime?: number }[] | null;
  /** The audio is kept for 30 days. */
  osUpload: { id: string; audioDeleteAfter: string | null; audioDeletedAt: string | null } | null;
  /** Moments marked while recording (§492): milliseconds from the start, and what was being said. */
  bookmarks: { at: number; words: string | null }[];
  actionItems: RecordingAction[];
}
