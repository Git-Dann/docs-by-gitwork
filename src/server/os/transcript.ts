// Joins whisper.cpp's timed text with pyannote's speaker turns. Pure, so it is tested without
// either model. Each text segment gets the speaker whose turn overlaps it most; a segment no turn
// touches keeps the previous speaker (or "Speaker 1"), so nothing is dropped.

export type WhisperSegment = { start: number; end: number; text: string }; // seconds
export type SpeakerTurn = { start: number; end: number; speaker: string }; // pyannote label, e.g. SPEAKER_00
export type TranscriptEntry = { speaker: string; text: string; startTime: number; endTime: number; voice?: string };

/** SPEAKER_00 → Speaker 1, in order of first appearance, so labels read naturally. */
function friendlyLabels(turns: SpeakerTurn[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const t of [...turns].sort((a, b) => a.start - b.start)) {
    if (!labels.has(t.speaker)) labels.set(t.speaker, `Speaker ${labels.size + 1}`);
  }
  return labels;
}

export function mergeSpeakers(segments: WhisperSegment[], turns: SpeakerTurn[]): TranscriptEntry[] {
  const labels = friendlyLabels(turns);
  const out: TranscriptEntry[] = [];
  let previous = "Speaker 1";
  let voice = "SPEAKER_00";
  for (const s of [...segments].sort((a, b) => a.start - b.start)) {
    const text = s.text.trim();
    if (!text) continue;
    let best: string | null = null;
    let bestOverlap = 0;
    for (const t of turns) {
      const overlap = Math.min(s.end, t.end) - Math.max(s.start, t.start);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = t.speaker;
      }
    }
    const speaker = best ? labels.get(best)! : previous;
    previous = speaker;
    voice = best ?? voice;
    const last = out[out.length - 1];
    // Consecutive lines from one speaker read as one paragraph.
    if (last && last.speaker === speaker && s.start - last.endTime < 2) {
      last.text = `${last.text} ${text}`;
      last.endTime = s.end;
    } else {
      out.push({ speaker, voice, text, startTime: s.start, endTime: s.end });
    }
  }
  return out;
}

export function flattenTranscript(entries: TranscriptEntry[]): string {
  return entries.map((e) => `${e.speaker}: ${e.text}`).join("\n");
}
