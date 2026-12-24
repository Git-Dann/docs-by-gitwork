/**
 * meeting-insights.ts — how a client's call notes are organised (§195).
 *
 * Scribe stores each call on its own. Read as a flat list, fifty calls are hard to work through,
 * so this file finds the structure that is already in them:
 *
 * - **Series.** Calls whose titles match once dates and numbering are removed (for example
 *   "Northwind — Weekly sync" each week) are one recurring series. A series gets a colour and,
 *   when the dates allow, a cadence such as "Every Thursday" or "Every other Monday". A title
 *   that appears once is not a series.
 * - **Kind.** Who attended decides the kind: two people is a 1:1, only our own domain is
 *   internal, and anyone from outside makes it a client call.
 * - **Owners.** Action items grouped by who has to do them, so each person can find their own.
 * - **Speakers.** The Gemini notes doc's transcript, read into speaker turns when it has one.
 *
 * All of it is pure and runs on data we already load. Nothing here calls a model.
 */

export type SeriesTone = "blue" | "emerald" | "violet" | "amber" | "teal" | "orange";

/** Series colours in the order they are given out: the busiest series gets the first. */
const SERIES_TONES: SeriesTone[] = ["blue", "emerald", "violet", "amber", "teal", "orange"];

/** A tint, a left stripe and an ink per tone. Readable on the light and the navy surfaces. */
export const SERIES_TONE_CLASS: Record<SeriesTone, { chip: string; stripe: string; ink: string }> = {
  blue: { chip: "border-[rgba(37,99,235,0.22)] bg-[rgba(37,99,235,0.08)] text-[#2563eb]", stripe: "bg-[#2563eb]", ink: "text-[#2563eb]" },
  emerald: { chip: "border-[rgba(5,150,105,0.22)] bg-[rgba(5,150,105,0.08)] text-[#059669]", stripe: "bg-[#059669]", ink: "text-[#059669]" },
  violet: { chip: "border-[rgba(124,58,237,0.22)] bg-[rgba(124,58,237,0.08)] text-[#7c3aed]", stripe: "bg-[#7c3aed]", ink: "text-[#7c3aed]" },
  amber: { chip: "border-[rgba(217,119,6,0.24)] bg-[rgba(217,119,6,0.09)] text-[#d97706]", stripe: "bg-[#d97706]", ink: "text-[#d97706]" },
  teal: { chip: "border-[rgba(13,148,136,0.22)] bg-[rgba(13,148,136,0.08)] text-[#0d9488]", stripe: "bg-[#0d9488]", ink: "text-[#0d9488]" },
  orange: { chip: "border-[rgba(234,88,12,0.22)] bg-[rgba(234,88,12,0.08)] text-[#ea580c]", stripe: "bg-[#ea580c]", ink: "text-[#ea580c]" },
};

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * A title with the parts that change from call to call removed: dates, times, "#12", "Week 4",
 * "(2)". What is left names the series. Lower case, single-spaced, and "x"/"×"/"&" read alike,
 * so "Northwind x Gitwork" and "Northwind × Gitwork" are one series.
 */
export function seriesKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[×&+]/g, " x ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b\d{1,2}[/.]\d{1,2}([/.]\d{2,4})?\b/g, " ")
    .replace(new RegExp(`\\b\\d{1,2}(st|nd|rd|th)?\\s+(${MONTHS})\\b(\\s+\\d{4})?`, "g"), " ")
    .replace(new RegExp(`\\b(${MONTHS})\\s+\\d{1,2}(st|nd|rd|th)?\\b(,?\\s+\\d{4})?`, "g"), " ")
    .replace(/\b\d{1,2}:\d{2}\b/g, " ")
    .replace(/\b(week|wk|sprint|session|part|no\.?)\s*\d+\b/g, "$1")
    .replace(/#\s*\d+|\(\s*\d+\s*\)/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How often a series meets, from its dates. Null when there are too few dates, or the gaps are
 * too uneven to call it a rhythm (an honest "N calls" beats a made-up cadence).
 */
export function cadenceOf(isoDates: Array<string | null>): string | null {
  const dates = isoDates
    .filter((d): d is string => Boolean(d))
    .map((d) => new Date(d))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());
  if (dates.length < 2) return null;

  const gaps: number[] = [];
  for (let i = 1; i < dates.length; i++) gaps.push((dates[i].getTime() - dates[i - 1].getTime()) / 86_400_000);
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];

  // The weekday the series keeps, when most of its calls share one.
  const counts = new Map<number, number>();
  for (const d of dates) counts.set(d.getUTCDay(), (counts.get(d.getUTCDay()) ?? 0) + 1);
  const [topDay, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const day = topCount / dates.length >= 0.6 ? WEEKDAYS[topDay] : null;

  if (median < 1.5) return "Daily";
  if (median <= 9) return day ? `Every ${day}` : "Weekly";
  if (median <= 17) return day ? `Every other ${day}` : "Fortnightly";
  if (median <= 38) return "Monthly";
  return null;
}

export interface MeetingSeries {
  key: string;
  /** The newest call's title — what the series is called today. */
  label: string;
  count: number;
  cadence: string | null;
  tone: SeriesTone;
  /** The calls in it, by id. */
  ids: string[];
}

/**
 * The recurring series among a client's calls, busiest first, each with a colour. Calls that
 * stand alone are left out; `seriesById` maps every call in a series to it.
 */
export function meetingSeries<T extends { id: string; title: string; startedAt: string | null }>(
  meetings: T[],
): { series: MeetingSeries[]; seriesById: Map<string, MeetingSeries> } {
  const groups = new Map<string, T[]>();
  for (const m of meetings) {
    const key = seriesKey(m.title);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const series = [...groups.entries()]
    .filter(([, ms]) => ms.length >= 2)
    .map(([key, ms]) => {
      const newest = [...ms].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""))[0];
      return { key, label: newest.title, count: ms.length, cadence: cadenceOf(ms.map((m) => m.startedAt)), ids: ms.map((m) => m.id) };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((s, i) => ({ ...s, tone: SERIES_TONES[i % SERIES_TONES.length] }));

  const seriesById = new Map<string, MeetingSeries>();
  for (const s of series) for (const id of s.ids) seriesById.set(id, s);
  return { series, seriesById };
}

export type MeetingKind = "client" | "internal" | "one-to-one";

export const MEETING_KIND_LABEL: Record<MeetingKind, string> = {
  client: "Client call",
  internal: "Team meeting",
  "one-to-one": "1:1",
};

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  return at > 0 ? email.slice(at + 1).trim().toLowerCase() || null : null;
}

/**
 * What kind of call it was, from who attended. `homeDomains` are our own (for Gitwork,
 * gitwork.co.uk). Null when nobody's address is known, rather than a guess.
 */
export function meetingKind(attendees: string[], homeDomains: string[]): MeetingKind | null {
  const emails = attendees.map((a) => a.trim()).filter((a) => a.includes("@"));
  if (emails.length === 0) return null;
  if (emails.length === 2) return "one-to-one";
  const home = new Set(homeDomains.map((d) => d.toLowerCase()));
  const external = emails.filter((e) => {
    const d = emailDomain(e);
    return d ? !home.has(d) : false;
  });
  return external.length === 0 ? "internal" : "client";
}

/**
 * Our own domain, when the viewer's address doesn't say: the domain on the most calls. Ours is on
 * every call (we only see calls we were in); a client's is only on theirs, so ours wins or ties.
 */
export function likelyHomeDomain(meetings: Array<{ attendees: string[] }>): string | null {
  const counts = new Map<string, number>();
  for (const m of meetings) {
    const seen = new Set(m.attendees.map(emailDomain).filter((d): d is string => Boolean(d)));
    for (const d of seen) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return top?.[0] ?? null;
}

/** A display name for an address: "alex.rivera@x.com" → "Alex Rivera". */
export function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ") || email;
}

export interface OwnerGroup<T> {
  /** As written in the notes; null for items nobody was named for. */
  owner: string | null;
  items: T[];
}

/**
 * The people one owner field names. Gemini often writes a shared action as "Harry Brown, Dan
 * Lindsay" or "Alex & Jess"; each of them owns it. Commas inside brackets ("Jess (Northwind,
 * London)") don't split, and a part that isn't name-like (lower case) stays with the one before.
 */
export function splitOwners(owner: string | null | undefined): string[] {
  const raw = owner?.trim();
  if (!raw) return [];
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  const flush = () => {
    const t = cur.trim();
    if (t) parts.push(t);
    cur = "";
  };
  const tokens = raw.split(/(\s+(?:and|&)\s+|\s*[,/;]\s*|[()])/i);
  for (const tok of tokens) {
    if (tok === undefined) continue;
    if (tok === "(") depth += 1;
    if (tok === ")") depth = Math.max(0, depth - 1);
    const isSep = /^(\s+(?:and|&)\s+|\s*[,/;]\s*)$/i.test(tok);
    if (isSep && depth === 0) flush();
    else cur += tok;
  }
  flush();
  // "Gitwork team, design" → a lower-case part is a description, not a second person.
  const merged: string[] = [];
  for (const p of parts) {
    if (merged.length > 0 && !/^\p{Lu}/u.test(p)) merged[merged.length - 1] += `, ${p}`;
    else merged.push(p);
  }
  return merged;
}

/**
 * Action items grouped by owner. Names that differ only in case or spacing are one person, and
 * an item owned by two people ("Harry Brown, Dan Lindsay") is in both of their lists. The people
 * with the most open items come first; unassigned items always last.
 */
export function groupByOwner<T extends { owner: string | null; done?: boolean }>(items: T[]): OwnerGroup<T>[] {
  const groups = new Map<string, OwnerGroup<T>>();
  for (const it of items) {
    const owners = splitOwners(it.owner);
    for (const name of owners.length ? owners : [null]) {
      const key = name ? name.toLowerCase().replace(/\s+/g, " ") : "";
      const g = groups.get(key) ?? { owner: name, items: [] };
      g.items.push(it);
      groups.set(key, g);
    }
  }
  const open = (g: OwnerGroup<T>) => g.items.filter((i) => !i.done).length;
  return [...groups.values()].sort((a, b) => {
    if (!a.owner !== !b.owner) return a.owner ? -1 : 1;
    return open(b) - open(a) || b.items.length - a.items.length || (a.owner ?? "").localeCompare(b.owner ?? "");
  });
}

export interface TranscriptTurn {
  speaker: string;
  text: string;
  /** "00:12:34" when the doc gave one. */
  at: string | null;
}

const TIMESTAMP = /^\d{1,2}:\d{2}(:\d{2})?$/;
// A turn starts "Name: words". The name is one to four capitalised words, so "Note: …" style
// prose with a lowercase or long run before the colon is not read as a speaker.
const TURN = /^([A-Z][\p{L}'’.-]*(?: [A-Z\p{Lu}][\p{L}'’.-]*){0,3}):\s+(.+)$/u;
const NOT_SPEAKERS = new Set(["Summary", "Details", "Decisions", "Note", "Notes", "Action items", "Next steps", "Attendees", "Invited", "Attachments", "Meeting records"]);

/**
 * The speaker turns in a Gemini notes doc, and the notes text that comes before them. A doc with
 * fewer than three turns has no transcript worth the name, so `turns` is empty and everything is
 * `notes`. Lines that continue a turn are joined to it.
 */
export function parseTranscript(text: string | null | undefined): { notes: string; turns: TranscriptTurn[] } {
  const raw = (text ?? "").replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  const turns: TranscriptTurn[] = [];
  let firstTurnLine = -1;
  let pendingAt: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (TIMESTAMP.test(line)) {
      pendingAt = line;
      continue;
    }
    const m = TURN.exec(line);
    if (m && !NOT_SPEAKERS.has(m[1])) {
      if (firstTurnLine < 0) firstTurnLine = i;
      turns.push({ speaker: m[1], text: m[2].trim(), at: pendingAt });
      pendingAt = null;
      continue;
    }
    if (turns.length > 0) turns[turns.length - 1].text += ` ${line}`;
  }

  if (turns.length < 3) return { notes: raw.trim(), turns: [] };
  // Drop a trailing "Transcript" heading (Gemini's "📖 Transcript") from the notes part.
  const notes = lines
    .slice(0, firstTurnLine)
    .join("\n")
    .replace(/\n[^\n]*transcript[^\n]*\n?[^\n]*$/i, "")
    .trim();
  return { notes, turns };
}

/** Each speaker in order of how much they said: for the speaker key above a transcript. */
export function speakerShare(turns: TranscriptTurn[]): Array<{ speaker: string; share: number }> {
  const words = new Map<string, number>();
  let total = 0;
  for (const t of turns) {
    const n = t.text.split(/\s+/).filter(Boolean).length;
    words.set(t.speaker, (words.get(t.speaker) ?? 0) + n);
    total += n;
  }
  return [...words.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([speaker, n]) => ({ speaker, share: total ? n / total : 0 }));
}

/** Which side of the call someone is on: ours, the client's, or not known. */
export type PersonSide = "us" | "client" | "unknown";

/** A person as the call notes draw them: a profile like the developer cards use. */
export interface PersonInfo {
  name: string;
  src: string | null;
  /** Job title for a teammate, the client's name for one of theirs. */
  role: string | null;
  /** Their Staff profile, when we have one to open. */
  href: string | null;
  side: PersonSide;
}

export interface DirectoryPerson {
  name: string;
  email?: string | null;
  src?: string | null;
  role?: string | null;
  href?: string | null;
}

/**
 * Turns the names and addresses in call notes into people (§195): a teammate by address, full
 * name or a first name only one teammate has, with their photo, title and profile; anyone else
 * as the client's. "Priya (Northwind)" is the client's, by the brackets Gemini adds.
 *
 * `unknownIsClient` says what a name that matches no teammate means. Portal knows every teammate,
 * so a stranger is the client's; the wiki only knows the people on this client, so it says
 * "unknown" rather than badge a Gitwork colleague with the client's logo.
 */
export function makePeopleResolver(opts: {
  team: DirectoryPerson[];
  homeDomain: string | null;
  clientName: string | null;
  unknownIsClient: boolean;
}) {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const byEmail = new Map<string, DirectoryPerson>();
  const byName = new Map<string, DirectoryPerson>();
  const byFirst = new Map<string, DirectoryPerson[]>();
  for (const p of opts.team) {
    if (p.email) byEmail.set(norm(p.email), p);
    if (!p.name) continue;
    byName.set(norm(p.name), p);
    const first = norm(p.name).split(" ")[0];
    byFirst.set(first, [...(byFirst.get(first) ?? []), p]);
  }
  const ours = (p: DirectoryPerson, fallbackName: string): PersonInfo => ({
    name: p.name || fallbackName,
    src: p.src ?? null,
    role: p.role ?? null,
    href: p.href ?? null,
    side: "us",
  });
  const theirs = (name: string): PersonInfo => ({ name, src: null, role: opts.clientName, href: null, side: "client" });

  function byNameFn(raw: string): PersonInfo {
    const bracket = /\(([^)]+)\)\s*$/.exec(raw);
    const name = raw.replace(/\s*\([^)]*\)\s*$/, "").trim() || raw.trim();
    const key = norm(name);
    // A voice nobody has named yet (§481): not one of the client's people just for being unknown.
    if (/^speaker \d+$/.test(key)) return { name, src: null, role: null, href: null, side: "unknown" };
    const exact = byName.get(key);
    if (exact) return ours(exact, name);
    const firsts = byFirst.get(key.split(" ")[0]) ?? [];
    if (!key.includes(" ") && firsts.length === 1) return ours(firsts[0], name);
    if (bracket) return { ...theirs(name), role: bracket[1].trim() };
    return opts.unknownIsClient ? theirs(name) : { name, src: null, role: null, href: null, side: "unknown" };
  }

  function byEmailFn(email: string): PersonInfo {
    const hit = byEmail.get(norm(email));
    if (hit) return ours(hit, nameFromEmail(email));
    const domain = emailDomain(email);
    if (domain && opts.homeDomain && domain === opts.homeDomain) {
      // One of ours without an account here: try their name before settling for the address.
      const named = byNameFn(nameFromEmail(email));
      return named.side === "us" ? named : { name: nameFromEmail(email), src: null, role: null, href: null, side: "us" };
    }
    return theirs(nameFromEmail(email));
  }

  return { byName: byNameFn, byEmail: byEmailFn };
}
