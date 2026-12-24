/**
 * What no scan can see: whether a backup has ever been restored, who holds the domain login. Asked
 * of a person, kept with who said it and when, and asked again once it is old. Never part of the
 * score or the release decision, because it is somebody's word and not something Pulse checked.
 */
export type SignOffAnswer = "YES" | "NOT_YET" | "NOT_NEEDED";

export interface SignOffQuestion {
  id: string;
  question: string;
  why: string;
  /** What to write beside the answer. Never a password. */
  hint: string;
  /** Asked again after this many months. */
  months: number;
}

export const SIGN_OFF_QUESTIONS: readonly SignOffQuestion[] = [
  { id: "backup_restored", question: "Has a backup been restored, to prove it works?", why: "A backup nobody has restored is a hope. This is the one that ends businesses.", hint: "When, and where the backups are kept", months: 6 },
  { id: "access_owned", question: "Does the client own the domain, hosting and code accounts?", why: "If they are in one person's name, the product leaves with that person.", hint: "Whose account each one is in. No passwords", months: 12 },
  { id: "two_people", question: "Can at least two people sign in to all of them?", why: "Holidays and illness happen on launch week too.", hint: "Who, and where the passwords are kept", months: 12 },
  { id: "rollback_tried", question: "Has somebody practised undoing a release?", why: "The first try should not be during an outage.", hint: "How it is done, and how long it took", months: 6 },
  { id: "who_is_told", question: "Does a named person hear about it when the product breaks?", why: "Otherwise a customer is the one who tells you.", hint: "Who, and how they are told", months: 6 },
  { id: "real_payment", question: "Has a real payment been taken and refunded?", why: "Test mode does not prove the live keys, the receipts or the refund.", hint: "When, and by whom", months: 12 },
  { id: "data_request", question: "Do you know how to export or delete one person's data?", why: "People can ask by law, and there is a month to answer.", hint: "How it is done", months: 12 },
  { id: "tried_on_phone", question: "Has somebody outside the team used it on their own phone?", why: "The people who built it know where to tap.", hint: "Who, and what they got stuck on", months: 6 },
];

export interface SignOff {
  question: string;
  answer: SignOffAnswer;
  note: string | null;
  byName: string | null;
  at: string;
}

export type SignOffState = "none" | "yes" | "not_yet" | "not_needed" | "old";

/** Whether an answer still holds. "Doesn't apply" never goes old; a yes does. */
export function signOffState(q: SignOffQuestion, answer: SignOff | undefined, now: Date = new Date()): SignOffState {
  if (!answer) return "none";
  if (answer.answer === "NOT_NEEDED") return "not_needed";
  if (answer.answer === "NOT_YET") return "not_yet";
  const until = new Date(answer.at);
  until.setUTCMonth(until.getUTCMonth() + q.months);
  return until.getTime() < now.getTime() ? "old" : "yes";
}

/** The newest answer to each question, from a list in any order. */
export function latestSignOffs(all: readonly SignOff[]): Map<string, SignOff> {
  const out = new Map<string, SignOff>();
  for (const a of all) if ((out.get(a.question)?.at ?? "") < a.at) out.set(a.question, a);
  return out;
}

export function signOffWords(q: SignOffQuestion, a: SignOff | undefined, now: Date = new Date()): string {
  const state = signOffState(q, a, now);
  if (!a || state === "none") return "Nobody has said.";
  const said = `${a.byName ?? "Someone"}, ${a.at.slice(0, 10)}`;
  const word = state === "yes" ? "Yes" : state === "old" ? "Yes, but that was a while ago, so check again" : state === "not_yet" ? "Not yet" : "Doesn't apply";
  return `${word} (${said}).${a.note ? ` ${a.note}` : ""}`;
}
