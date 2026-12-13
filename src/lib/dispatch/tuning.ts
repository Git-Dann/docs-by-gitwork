/**
 * Tune Dispatch (§304), after Afterdesk's Hitch v2 "Depot · Tuning" designs: people rate answers,
 * Super Admins review the ones that went wrong, find the cause and fix it at the source.
 *
 * Pure: how a stored chat splits into turns (a question and everything Dispatch did to answer
 * it), what a rating copies out of one, and the review vocabulary. Storage is in
 * src/server/dispatch/tuning.ts.
 */

/** A stored DispatchMessage, as far as this file needs one. */
export interface StoredRow {
  role: string;
  content: unknown;
}

export interface ChatTurn {
  question: string;
  answer: string;
  /** Tool names called while answering, in order, without repeats. */
  tools: string[];
  /** Library entries read or quoted (ids from the `<source kind="library">` blocks). */
  library: string[];
}

type Block = { type?: string; text?: string; name?: string; content?: unknown };

const blocks = (content: unknown): Block[] => (Array.isArray(content) ? (content as Block[]).filter((b) => b && typeof b === "object") : []);

function textOf(content: unknown): string[] {
  if (typeof content === "string") return [content];
  return blocks(content)
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string);
}

/**
 * A user row is a QUESTION when the person wrote it: it has text and no tool results. The
 * tool-results row can carry a text block too (the "last lookup" nudge), which is not a question.
 */
export function isQuestionRow(row: StoredRow): boolean {
  if (row.role !== "user") return false;
  if (blocks(row.content).some((b) => b.type === "tool_result")) return false;
  return questionText(row.content).length > 0;
}

/**
 * Blocks Foundry adds beside a question for the model: the chat context, the Slack conversation
 * around it (§172) and matching approved answers (§305). None of them is the person's words.
 */
const ADDED_BLOCK = /^<(chat_context>|approved_answers>|source kind="slack_conversation")/;
export const isAddedBlock = (t: string) => ADDED_BLOCK.test(t);

/** The person's own words in a question row, without the blocks Foundry added. */
export function questionText(content: unknown): string {
  return textOf(content)
    .filter((t) => !isAddedBlock(t))
    .join("\n")
    .trim();
}

const LIBRARY_SOURCE = /<source kind="library" id="([^"#]+)/g;

function libraryIdsIn(content: unknown): string[] {
  const out: string[] = [];
  const scan = (s: string) => {
    for (const m of s.matchAll(LIBRARY_SOURCE)) if (m[1] !== "list") out.push(m[1]);
  };
  for (const b of blocks(content)) {
    if (b.type !== "tool_result") continue;
    if (typeof b.content === "string") scan(b.content);
    else for (const t of textOf(b.content)) scan(t);
  }
  return out;
}

/** A chat as its turns, in order. Rows before the first question are ignored. */
export function chatTurns(rows: StoredRow[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const row of rows) {
    if (isQuestionRow(row)) {
      turns.push({ question: questionText(row.content), answer: "", tools: [], library: [] });
      continue;
    }
    const turn = turns[turns.length - 1];
    if (!turn) continue;
    if (row.role === "assistant") {
      const text = textOf(row.content).join("").trim();
      if (text) turn.answer = turn.answer ? `${turn.answer}\n\n${text}` : text;
      for (const b of blocks(row.content)) if (b.type === "tool_use" && b.name && !turn.tools.includes(b.name)) turn.tools.push(b.name);
    } else {
      for (const id of libraryIdsIn(row.content)) if (!turn.library.includes(id)) turn.library.push(id);
    }
  }
  return turns;
}

// ─── Review vocabulary ───────────────────────────────────────────────────────

export type Rating = "up" | "down";
export type RatingStatus = "open" | "resolved";

/** Why an answer went wrong. Each one points at what to change (Afterdesk's "Fix the cause"). */
export type RootCause = "outdated" | "wrong_source" | "missing" | "misread" | "other";
export const ROOT_CAUSES: RootCause[] = ["outdated", "wrong_source", "missing", "misread", "other"];
export const CAUSE_LABEL: Record<RootCause, string> = {
  outdated: "Outdated source",
  wrong_source: "Wrong source",
  missing: "Missing from Dispatch",
  misread: "Misread the question",
  other: "Something else",
};
/** What to do about it, shown once a cause is picked. */
export const CAUSE_FIX: Record<RootCause, string> = {
  outdated: "Lower or exclude the old source below, and pin the current one. A link refreshes weekly; an upload needs its new version.",
  wrong_source: "Lower or exclude the source it leaned on below, or tie it to the client it's really for.",
  missing: "Add what it needed to the Library: upload the file, or add a link to the page that is the source of truth.",
  misread: "Nothing to change in the sources. Note how it should have read the question, so the pattern is visible.",
  other: "Say what happened in the note, so whoever looks next has the context.",
};
export const asCause = (c: string | null | undefined): RootCause | null => (ROOT_CAUSES.includes(c as RootCause) ? (c as RootCause) : null);

/** Comments and copies are capped, so a rating can't carry a whole chat. */
export const RATING_COMMENT_MAX = 1000;
export const RATING_TEXT_MAX = 8000;
export const clipText = (s: string, max = RATING_TEXT_MAX) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** What the rater is told before a thumbs down is sent. */
export const SHARE_NOTICE = "Your question and this answer go to your Super Admins, so they can fix what Dispatch got wrong. The rest of the chat stays private.";

export interface TuningSummary {
  rated: number;
  helpful: number;
  /** Thumbs up as a share of everything rated, 0–100, or null with nothing rated. */
  helpfulPct: number | null;
  needsReview: number;
  resolved: number;
}

export function summarise(rows: { rating: string; status: string }[]): TuningSummary {
  const rated = rows.length;
  const helpful = rows.filter((r) => r.rating === "up").length;
  return {
    rated,
    helpful,
    helpfulPct: rated ? Math.round((helpful / rated) * 100) : null,
    needsReview: rows.filter((r) => r.rating === "down" && r.status === "open").length,
    resolved: rows.filter((r) => r.rating === "down" && r.status === "resolved").length,
  };
}

const squash = (s: string) => s.replace(/\s+/g, "").slice(0, 200);

/**
 * Which stored turn the panel means. It counts questions on screen, which can drift from what
 * was stored (a question refused before it was saved still shows), so the opening of the answer
 * it shows decides: the matching turn nearest the one it counted. -1 when none matches.
 */
export function matchTurn(turns: ChatTurn[], turn: number, answerStart?: string | null): number {
  const want = answerStart ? squash(answerStart) : "";
  const fits = (i: number) => {
    const t = turns[i];
    if (!t || !t.answer) return false;
    if (!want) return true;
    const have = squash(t.answer);
    return have.startsWith(want) || want.startsWith(have);
  };
  if (fits(turn)) return turn;
  if (!want) return -1;
  let best = -1;
  for (let i = 0; i < turns.length; i++) if (fits(i) && (best === -1 || Math.abs(i - turn) < Math.abs(best - turn))) best = i;
  return best;
}

// ─── Answers Dispatch couldn't give, or wasn't sure of (§305) ─────────────────

/** "no_answer": it said it couldn't find or doesn't have it. "low_confidence": it hedged. */
export type AnswerSignal = "no_answer" | "low_confidence";
export const SIGNAL_LABEL: Record<AnswerSignal, string> = { no_answer: "No answer", low_confidence: "Low confidence" };

const NO_ANSWER = [
  /\b(couldn['’]t|could not|can['’]t|cannot|wasn['’]t able to|was unable to|unable to)\s+(find|see|locate|tell|work out|confirm)\b/i,
  /\b(don['’]t|do not)\s+have\s+(any\s+)?(information|details|records?|data|access|anything)\b/i,
  /\b(no|nothing)\s+(information|record|records|mention|details|data)\s+(of|about|on|for|in)\b/i,
  /\bthere['’]s nothing (in|on|about)\b/i,
  /\bI came up blank\b/i,
];
const HEDGE = [
  /\bI['’]m not (entirely |completely |fully )?(sure|certain)\b/i,
  /\bI (think|believe|assume|suspect)\b/i,
  /\b(probably|possibly|presumably)\b/i,
  /\b(it|this|that) (seems|appears) (to be|that)\b/i,
  /\bmight (be|have)\b/i,
  /\bif I['’]m reading (it|this|that) right\b/i,
];

/**
 * What an answer says about itself, read from its text (the same reading in the panel and on
 * the server). Only its opening counts: an answer that gives the facts and then says it couldn't
 * find one detail is an answer. Two hedges make "low confidence"; one is just how people talk.
 */
export function answerSignal(answer: string): AnswerSignal | null {
  const text = answer.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const opening = text.slice(0, 280);
  if (NO_ANSWER.some((re) => re.test(opening))) return "no_answer";
  const hedges = HEDGE.filter((re) => re.test(text)).length;
  return hedges >= 2 ? "low_confidence" : null;
}
export const asSignal = (s: string | null | undefined): AnswerSignal | null => (s === "no_answer" || s === "low_confidence" ? s : null);

/** What a person is asked when an answer looks like a gap, before anything is sent. */
export const SIGNAL_ASK: Record<AnswerSignal, { line: string; button: string }> = {
  no_answer: { line: "Dispatch couldn't answer this.", button: "Send to Super Admins" },
  low_confidence: { line: "Dispatch wasn't sure about this.", button: "Flag for review" },
};
