/**
 * Tune Dispatch, the second slice (§305), after Afterdesk's "Depot · Tuning": Vocabulary, Answer
 * rules and Approved answers, edited as a DRAFT, checked with Test questions, then Published.
 * Live Dispatch reads only the latest published version.
 *
 * Pure: the shape, its limits, what it adds to Dispatch's instructions, how a question finds an
 * approved answer, and how a test answer is checked. Storage: src/server/dispatch/tuning-config.ts.
 */

import { z } from "zod";

export const VOCAB_MAX = 200;
export const APPROVED_MAX = 200;
export const CUSTOM_RULES_MAX = 20;
export const TEST_MAX = 50;

export const vocabEntrySchema = z.object({
  id: z.string().min(1).max(40),
  term: z.string().trim().min(1).max(80),
  meaning: z.string().trim().min(1).max(400),
  /** Other ways people say it ("SOW", "statement of work"). */
  aliases: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
});

export const rulesSchema = z.object({
  /** Say where each fact comes from. */
  cite: z.boolean().default(false),
  /** Never fill a gap with a guess: say it wasn't found. */
  noGuess: z.boolean().default(false),
  /** Say when what it found is older than `staleDays`. */
  flagOld: z.boolean().default(false),
  staleDays: z.number().int().min(7).max(730).default(90),
  /** Lead with the answer, briefly. */
  concise: z.boolean().default(false),
  /** British spelling and dates. */
  british: z.boolean().default(false),
  custom: z.array(z.string().trim().min(1).max(300)).max(CUSTOM_RULES_MAX).default([]),
});

export const approvedSchema = z.object({
  id: z.string().min(1).max(40),
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(4000),
  /** Only for this client's chats; null for every client. */
  clientId: z.string().min(1).max(40).nullable().default(null),
});

export const tuningConfigSchema = z.object({
  vocabulary: z.array(vocabEntrySchema).max(VOCAB_MAX).default([]),
  rules: rulesSchema.default({ cite: false, noGuess: false, flagOld: false, staleDays: 90, concise: false, british: false, custom: [] }),
  approved: z.array(approvedSchema).max(APPROVED_MAX).default([]),
});

export type VocabEntry = z.infer<typeof vocabEntrySchema>;
export type AnswerRules = z.infer<typeof rulesSchema>;
export type ApprovedAnswer = z.infer<typeof approvedSchema>;
export type TuningConfig = z.infer<typeof tuningConfigSchema>;

export const EMPTY_CONFIG: TuningConfig = tuningConfigSchema.parse({});

/** A stored config, read leniently: anything that doesn't parse is treated as empty. */
export function readConfig(raw: unknown): TuningConfig {
  const parsed = tuningConfigSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : EMPTY_CONFIG;
}

export const RULE_TEXT = {
  cite: "Say where each fact comes from: the page, file, task or record you read it in.",
  noGuess: "If you can't find something, say so plainly and say where you looked. Never fill a gap with a guess.",
  flagOld: (days: number) => `When what you found is more than ${days} days old, say how old it is, so the person can judge it.`,
  concise: "Lead with the answer in one or two sentences, then only the detail that matters.",
  british: "Write in British English: British spelling, and dates as 3 March 2026.",
} as const;

export const RULE_LABEL: Record<"cite" | "noGuess" | "flagOld" | "concise" | "british", string> = {
  cite: "Name the source",
  noGuess: "Never guess",
  flagOld: "Flag old information",
  concise: "Answer first, briefly",
  british: "British English",
};

/** The rules as lines for Dispatch's instructions, in a fixed order. */
export function ruleLines(rules: AnswerRules): string[] {
  const out: string[] = [];
  if (rules.cite) out.push(RULE_TEXT.cite);
  if (rules.noGuess) out.push(RULE_TEXT.noGuess);
  if (rules.flagOld) out.push(RULE_TEXT.flagOld(rules.staleDays));
  if (rules.concise) out.push(RULE_TEXT.concise);
  if (rules.british) out.push(RULE_TEXT.british);
  return [...out, ...rules.custom];
}

const PROMPT_CAP = 12_000;

/**
 * What the published config adds to Dispatch's instructions: this business's words and its
 * answer rules. Empty string when there's nothing. Sent as a second, separately cached system
 * block, so the shared prompt's cache is untouched.
 */
export function tuningPromptBlock(config: TuningConfig): string {
  const parts: string[] = [];
  if (config.vocabulary.length) {
    const lines = config.vocabulary.map((v) => `- ${v.term}${v.aliases.length ? ` (also: ${v.aliases.join(", ")})` : ""}: ${v.meaning}`);
    parts.push(`<vocabulary>\nWords this business uses, and what they mean here. Read questions with these meanings, and search for both the term and its other names.\n${lines.join("\n")}\n</vocabulary>`);
  }
  const rules = ruleLines(config.rules);
  if (rules.length) {
    parts.push(`<answer_rules>\nThis business's rules for your answers. Follow them as well as everything above; where they conflict, the rules above about privacy and access win.\n${rules.map((r, i) => `${i + 1}. ${r}`).join("\n")}\n</answer_rules>`);
  }
  return parts.join("\n\n").slice(0, PROMPT_CAP);
}

// ─── Approved answers: which one a question means ─────────────────────────────

const STOP = new Set(
  "a an and are as at be but by can could do does for from had has have how i if in into is it its me my of on or our please should so that the their them then there these they this to us was we were what when where which who why will with would you your".split(" "),
);

export function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9£$%.\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ""))
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/**
 * Folds each term and alias onto one token, so "SOW" and "statement of work" count as the same
 * word. Phrases are matched as runs of words, longest first; a term with no words left after the
 * stopwords (an "IT") is skipped rather than folding everything onto nothing.
 */
function canonical(vocab: VocabEntry[]): (w: string[]) => string[] {
  const phrases: { ws: string[]; key: string }[] = [];
  for (const v of vocab) {
    const keyWords = words(v.term);
    if (!keyWords.length) continue;
    const key = keyWords.join("_");
    for (const a of [v.term, ...v.aliases]) {
      const ws = words(a);
      if (ws.length) phrases.push({ ws, key });
    }
  }
  phrases.sort((x, y) => y.ws.length - x.ws.length);
  return (ws) => {
    const out: string[] = [];
    for (let i = 0; i < ws.length; ) {
      const hit = phrases.find((p) => p.ws.every((w, j) => ws[i + j] === w));
      if (hit) {
        out.push(hit.key);
        i += hit.ws.length;
      } else {
        out.push(ws[i]);
        i += 1;
      }
    }
    return out;
  };
}

/**
 * How alike two questions are: shared words over the smaller set, 0–1. With two or more words on
 * either side it needs at least two in common, so a one-word question ("Acme?") doesn't match
 * every approved answer that mentions Acme.
 */
export function questionMatch(a: string, b: string, vocab: VocabEntry[] = []): number {
  const fold = canonical(vocab);
  const A = new Set(fold(words(a)));
  const B = new Set(fold(words(b)));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  if (shared < Math.min(2, Math.max(A.size, B.size))) return 0;
  return shared / Math.min(A.size, B.size);
}

export const APPROVED_MATCH_MIN = 0.6;

/**
 * For Tuning's "Try a question" (§310): every approved answer the question would match, any
 * client, best first, so a Super Admin can see what a question pulls in before publishing.
 */
export function previewMatches(config: TuningConfig, question: string): { answer: ApprovedAnswer; score: number }[] {
  return config.approved
    .map((answer) => ({ answer, score: questionMatch(question, answer.question, config.vocabulary) }))
    .filter((m) => m.score >= APPROVED_MATCH_MIN)
    .sort((a, b) => b.score - a.score);
}

/** The approved answers a question most likely means (at most two), for this client's chat. */
export function matchApproved(config: TuningConfig, question: string, clientId: string | null): { answer: ApprovedAnswer; score: number }[] {
  return config.approved
    .filter((a) => !a.clientId || a.clientId === clientId)
    .map((answer) => ({ answer, score: questionMatch(question, answer.question, config.vocabulary) }))
    .filter((m) => m.score >= APPROVED_MATCH_MIN)
    .sort((x, y) => y.score - x.score)
    .slice(0, 2);
}

/** The block added to a question when an approved answer matches. */
export function approvedBlock(matches: { answer: ApprovedAnswer }[]): string | null {
  if (!matches.length) return null;
  // An answer can't close the block it sits in, whatever a Super Admin typed.
  const safe = (t: string) => t.replace(/<\/?(approved_answers|approved)\b[^>]*>/gi, "");
  const body = matches.map((m) => `<approved question="${safe(m.answer.question).replace(/"/g, "'")}">\n${safe(m.answer.answer)}\n</approved>`).join("\n");
  return `<approved_answers>\nA Super Admin approved these answers for questions like this one. If one answers what was asked, give it (in your own words is fine, the facts unchanged), and you need not look anything up. If it doesn't fit, ignore it.\n${body}\n</approved_answers>`;
}

// ─── Draft vs live ───────────────────────────────────────────────────────────

export interface ConfigChanges {
  vocabulary: number;
  rules: number;
  approved: number;
  total: number;
}

function diffById<T extends { id: string }>(a: T[], b: T[]): number {
  const before = new Map(b.map((x) => [x.id, JSON.stringify(x)]));
  const after = new Map(a.map((x) => [x.id, JSON.stringify(x)]));
  let n = 0;
  for (const [id, v] of after) if (before.get(id) !== v) n++;
  for (const id of before.keys()) if (!after.has(id)) n++;
  return n;
}

/** How many things the draft changes from what's live. */
export function configChanges(draft: TuningConfig, live: TuningConfig): ConfigChanges {
  const vocabulary = diffById(draft.vocabulary, live.vocabulary);
  const approved = diffById(draft.approved, live.approved);
  const ruleKeys = ["cite", "noGuess", "flagOld", "concise", "british"] as const;
  let rules = ruleKeys.filter((k) => draft.rules[k] !== live.rules[k]).length;
  if (draft.rules.flagOld && live.rules.flagOld && draft.rules.staleDays !== live.rules.staleDays) rules++;
  const a = new Set(draft.rules.custom);
  const b = new Set(live.rules.custom);
  rules += [...a].filter((x) => !b.has(x)).length + [...b].filter((x) => !a.has(x)).length;
  return { vocabulary, rules, approved, total: vocabulary + rules + approved };
}

export interface ChangeItem {
  area: "vocabulary" | "rules" | "approved";
  kind: "added" | "removed" | "edited" | "on" | "off";
  label: string;
}

function listById<T extends { id: string }>(area: ChangeItem["area"], a: T[], b: T[], label: (x: T) => string): ChangeItem[] {
  const before = new Map(b.map((x) => [x.id, x]));
  const after = new Set(a.map((x) => x.id));
  const out: ChangeItem[] = [];
  for (const x of a) {
    const old = before.get(x.id);
    if (!old) out.push({ area, kind: "added", label: label(x) });
    else if (JSON.stringify(old) !== JSON.stringify(x)) out.push({ area, kind: "edited", label: label(x) });
  }
  for (const x of b) if (!after.has(x.id)) out.push({ area, kind: "removed", label: label(x) });
  return out;
}

/**
 * What the draft changes, item by item, for the publish dialog (§312). Compares exactly as
 * `configChanges` does, so the list is always as long as its total.
 */
export function changeList(draft: TuningConfig, live: TuningConfig): ChangeItem[] {
  const out = listById("vocabulary", draft.vocabulary, live.vocabulary, (v) => v.term);
  for (const k of ["cite", "noGuess", "flagOld", "concise", "british"] as const) {
    if (draft.rules[k] !== live.rules[k]) out.push({ area: "rules", kind: draft.rules[k] ? "on" : "off", label: RULE_LABEL[k] });
  }
  if (draft.rules.flagOld && live.rules.flagOld && draft.rules.staleDays !== live.rules.staleDays) {
    out.push({ area: "rules", kind: "edited", label: `${RULE_LABEL.flagOld}: ${live.rules.staleDays} → ${draft.rules.staleDays} days` });
  }
  const a = new Set(draft.rules.custom);
  const b = new Set(live.rules.custom);
  for (const x of a) if (!b.has(x)) out.push({ area: "rules", kind: "added", label: x });
  for (const x of b) if (!a.has(x)) out.push({ area: "rules", kind: "removed", label: x });
  out.push(...listById("approved", draft.approved, live.approved, (q) => q.question));
  return out;
}

// ─── Test questions ──────────────────────────────────────────────────────────

/** A test question as the routes accept it. */
export const testSchema = z
  .object({
    question: z.string().trim().min(3).max(500),
    clientId: z.string().min(1).max(40).nullable().optional(),
    mustInclude: z.array(z.string().max(120)).max(10).optional(),
    mustNotInclude: z.array(z.string().max(120)).max(10).optional(),
  })
  .strict();


const norm = (s: string) => s.toLowerCase().replace(/[*_`]/g, "").replace(/\s+/g, " ");

/** A test passes when the answer says every "must say" and none of the "must not say". */
export function checkTestAnswer(answer: string, mustInclude: string[], mustNotInclude: string[]): { passed: boolean; missing: string[]; unwanted: string[] } {
  const text = norm(answer);
  const missing = mustInclude.filter((p) => p.trim() && !text.includes(norm(p.trim())));
  const unwanted = mustNotInclude.filter((p) => p.trim() && text.includes(norm(p.trim())));
  return { passed: text.trim().length > 0 && !missing.length && !unwanted.length, missing, unwanted };
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/**
 * The facts in an approved answer a test should check for (§315): money ("£650", "$1,200"),
 * percentages, durations ("10 working days"), and other numbers of two or more digits, in the
 * order they appear, at most three. An answer with none gives none: the Super Admin adds their own.
 */
export function suggestMustInclude(answer: string): string[] {
  const found: string[] = [];
  const n = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
  const re = new RegExp(String.raw`[£$€]\s?(?:${n})(?:\s?[km]\b)?|(?:${n})\s?%|\d+(?:\.\d+)?\s(?:working\s)?(?:hours?|days?|weeks?|months?|years?)\b|\b(?:\d{1,3}(?:,\d{3})+|\d{2,})(?:\.\d+)?\b`, "gi");
  for (const m of answer.matchAll(re)) {
    const v = m[0].trim();
    if (!found.some((f) => f.includes(v) || v.includes(f))) found.push(v);
    if (found.length === 3) break;
  }
  return found;
}

export interface VocabPaste {
  entries: VocabEntry[];
  skipped: { line: number; text: string; reason: string }[];
}

const SEPARATORS = [" — ", " – ", " - ", ": "];

/**
 * Terms pasted as a list, one per line (§313): "SOW — Statement of work", "SOW: …", or a row
 * copied from a spreadsheet (term, meaning, other names in tabbed columns). Other names can also
 * go in brackets after the term: "SOW (statement of work, scope doc) — …". A term already in
 * `existing`, or earlier in the paste, is skipped rather than overwritten, case ignored.
 */
export function parseVocabPaste(text: string, existing: VocabEntry[]): VocabPaste {
  const seen = new Set(existing.map((v) => v.term.toLowerCase()));
  const room = Math.max(0, VOCAB_MAX - existing.length);
  const entries: VocabEntry[] = [];
  const skipped: VocabPaste["skipped"] = [];
  text.split(/\r?\n/).forEach((raw, n) => {
    const line = raw.trim();
    if (!line) return;
    const skip = (reason: string) => skipped.push({ line: n + 1, text: line.slice(0, 120), reason });
    let head: string;
    let meaning: string;
    let aliases: string[] = [];
    if (raw.includes("\t")) {
      const cols = raw.split("\t").map((c) => c.trim());
      [head, meaning] = [cols[0] ?? "", cols[1] ?? ""];
      aliases = (cols[2] ?? "").split(",").map((a) => a.trim()).filter(Boolean);
    } else {
      const sep = SEPARATORS.map((x) => ({ x, at: line.indexOf(x) })).filter((s) => s.at > 0).sort((a, b) => a.at - b.at)[0];
      if (!sep) return skip("No meaning: put a dash or a colon after the term");
      head = line.slice(0, sep.at).trim();
      meaning = line.slice(sep.at + sep.x.length).trim();
    }
    const bracket = head.match(/^(.*?)\s*\(([^)]*)\)$/);
    if (bracket) {
      head = bracket[1].trim();
      aliases = [...bracket[2].split(",").map((a) => a.trim()).filter(Boolean), ...aliases];
    }
    if (!head) return skip("No term before the dash");
    if (!meaning) return skip("No meaning after the term");
    if (head.length > 80) return skip("Term is longer than 80 characters");
    if (meaning.length > 400) return skip("Meaning is longer than 400 characters");
    if (seen.has(head.toLowerCase())) return skip("Already a term");
    if (entries.length >= room) return skip(`Over the ${VOCAB_MAX}-term limit`);
    seen.add(head.toLowerCase());
    const uniq = [...new Set(aliases.map((a) => a.slice(0, 80)))].filter((a) => a.toLowerCase() !== head.toLowerCase()).slice(0, 10);
    entries.push({ id: newId(), term: head, meaning, aliases: uniq });
  });
  return { entries, skipped };
}

/**
 * The vocabulary as text Paste a list reads back (§318): one term a line, as tab-separated
 * columns (term, meaning, other names), so it also drops straight into a spreadsheet. Line breaks
 * inside a meaning become spaces, since a paste reads one term a line.
 */
export function vocabToText(entries: VocabEntry[]): string {
  const flat = (t: string) => t.replace(/\s*[\r\n\t]+\s*/g, " ").trim();
  return entries.map((v) => [flat(v.term), flat(v.meaning), v.aliases.map(flat).join(", ")].join("\t").replace(/\t$/, "")).join("\n");
}

/**
 * Names the vocabulary gives to two terms at once (§322): another name that is also a term, or
 * that two terms both claim. Dispatch searches for every name, so one name meaning two things
 * points it at both. Keyed by term id, a line per clash, case ignored.
 */
export function vocabClashes(entries: VocabEntry[]): Record<string, string[]> {
  const owners = new Map<string, { id: string; term: string }[]>();
  const claim = (name: string, v: VocabEntry) => {
    const k = name.trim().toLowerCase();
    if (!k) return;
    const list = owners.get(k) ?? [];
    if (!list.some((o) => o.id === v.id)) list.push({ id: v.id, term: v.term });
    owners.set(k, list);
  };
  for (const v of entries) {
    claim(v.term, v);
    for (const a of v.aliases) claim(a, v);
  }
  const out: Record<string, string[]> = {};
  for (const v of entries) {
    for (const a of v.aliases) {
      const others = (owners.get(a.trim().toLowerCase()) ?? []).filter((o) => o.id !== v.id).map((o) => o.term);
      if (others.length) (out[v.id] ??= []).push(`“${a}” is also a name for ${others.join(", ")}`);
    }
  }
  return out;
}

/** A question as two approved answers would be compared (§324): case, punctuation and spacing ignored. */
export function sameQuestionKey(q: string): string {
  return q.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * Approved answers that ask the same question where both could apply (§324): the same client, or
 * one of them for every client. Keyed by answer id, a line per clash.
 */
export function approvedClashes(entries: ApprovedAnswer[], clientName: (id: string) => string | null = () => null): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const scope = (a: ApprovedAnswer) => (a.clientId ? (clientName(a.clientId) ?? "one client") : "every client");
  for (const a of entries) {
    for (const b of entries) {
      if (a.id === b.id || sameQuestionKey(a.question) !== sameQuestionKey(b.question)) continue;
      if (a.clientId && b.clientId && a.clientId !== b.clientId) continue;
      (out[a.id] ??= []).push(`Another approved answer asks the same, for ${scope(b)}`);
    }
  }
  return out;
}

/** What's wrong with a test's two phrase lists (§323): a phrase in both, or more than are kept. */
export function testPhraseProblems(must: string[], mustNot: string[], max = 10): string[] {
  const out: string[] = [];
  const not = new Set(mustNot.map((x) => x.toLowerCase()));
  const both = [...new Set(must.filter((x) => not.has(x.toLowerCase())))];
  if (both.length) out.push(`${both.map((x) => `“${x}”`).join(", ")} can't be in both lists: the test could never pass.`);
  if (must.length > max) out.push(`Only the first ${max} things it must say are kept.`);
  if (mustNot.length > max) out.push(`Only the first ${max} things it must not say are kept.`);
  return out;
}

/** A list longer than this gets a Find box (§316). */
export const FIND_FROM = 8;

/**
 * Whether a row matches what was typed in a Find box (§316): every word of the query appears
 * somewhere in the row's texts, ignoring case and accents. An empty query matches everything.
 */
export function matchesFind(query: string, texts: (string | null | undefined)[]): boolean {
  const fold = (t: string) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(texts.filter(Boolean).join(" \n "));
  return words.every((w) => hay.includes(w));
}
