/**
 * Who a transcript's voices are (§453). Each line keeps the voice it came from (`voice`,
 * e.g. SPEAKER_00) beside the name shown for it, so a name can be changed, or two voices
 * given one name, and undone later. Pure, and shared by the page and the server.
 */

export type VoicedLine = { speaker: string; voice?: string };

const LABEL = /^Speaker (\d{1,3})$/;

/** The voice a line belongs to. Lines from before §453 have none, so it's read back from their label. */
export function voiceOf(line: VoicedLine): string {
  if (line.voice) return line.voice;
  const n = LABEL.exec(line.speaker);
  return n ? `SPEAKER_${String(Number(n[1]) - 1).padStart(2, "0")}` : line.speaker;
}

/** What each voice is called when nobody has named it: Speaker 1, 2, 3, as they first speak. */
export function defaultLabels(lines: VoicedLine[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of lines) if (!out.has(voiceOf(l))) out.set(voiceOf(l), `Speaker ${out.size + 1}`);
  return out;
}

/** The voices in a transcript, in the order they first speak, with their current names. */
export function voices(lines: VoicedLine[]): { voice: string; name: string; named: boolean }[] {
  const defaults = defaultLabels(lines);
  const now = new Map<string, string>();
  for (const l of lines) if (!now.has(voiceOf(l))) now.set(voiceOf(l), l.speaker);
  return [...now].map(([voice, name]) => ({ voice, name, named: name !== defaults.get(voice) && !LABEL.test(name) }));
}

/** The lines with new names. An empty name puts "Speaker 2" back; a voice that isn't there is ignored. */
export function nameVoices<T extends VoicedLine>(lines: T[], names: Record<string, string>): (T & { voice: string })[] {
  const defaults = defaultLabels(lines);
  return lines.map((l) => {
    const voice = voiceOf(l);
    if (!Object.hasOwn(names, voice)) return { ...l, voice };
    return { ...l, voice, speaker: names[voice].trim() || defaults.get(voice)! };
  });
}

/** "Speaker 1" → "Sam" for each label that has a name now, for text written before it had one. */
export function labelChanges(before: VoicedLine[], after: VoicedLine[]): Map<string, string> {
  const out = new Map<string, string>();
  before.forEach((l, i) => {
    if (LABEL.test(l.speaker) && after[i] && after[i].speaker !== l.speaker) out.set(l.speaker, after[i].speaker);
  });
  return out;
}

/** The labels a transcript would have had, for the voices that have names now. */
export function namedSince(lines: VoicedLine[]): Map<string, string> {
  const defaults = defaultLabels(lines);
  return new Map(voices(lines).filter((v) => v.named).map((v) => [defaults.get(v.voice)!, v.name]));
}

/** Swaps whole labels in every string of [value], all at once so two can trade places. "Speaker 1" never matches in "Speaker 12". */
export function swapLabels<T>(value: T, changes: Map<string, string>): T {
  if (!changes.size) return value;
  const find = new RegExp(`\\b(?:${[...changes.keys()].join("|")})\\b`, "g"); // labels only: letters, a space, digits
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(find, (m) => changes.get(m)!);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
