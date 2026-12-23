/**
 * Saying a Foundry status or priority in a tool's own words (CLAUDE.md §447, §452). Pure.
 *
 * Every tool has its own idea of a status: a workflow step, a list, a section, a label. These
 * choose one that's already there. Nothing is ever made up in a client's tool, a finished status
 * that means "gave up" is never picked for someone, and where there's no telling which of several
 * is meant, a person is asked instead.
 */

import { statusGuess } from "@/lib/integrations/item";
import { parseStatusMap, statusKey } from "@/lib/integrations/status-map";

type Category = "new" | "indeterminate" | "done";
const CATEGORY: Record<string, Category> = { BACKLOG: "new", TODO: "new", DOING: "indeterminate", IN_REVIEW: "indeterminate", UI_DONE: "indeterminate", DONE: "done" };
const LABEL: Record<string, string> = { BACKLOG: "Backlog", TODO: "To do", DOING: "Doing", IN_REVIEW: "In review", UI_DONE: "UI done", DONE: "Done" };
export const statusLabel = (s: string): string => LABEL[s] ?? s;
/** What teams call each one, best first, for when there are several. */
const USUAL: Record<string, string[]> = {
  BACKLOG: ["backlog"],
  TODO: ["to do", "todo", "open", "selected for development", "ready", "not started", "new"],
  DOING: ["in progress", "doing", "in development"],
  IN_REVIEW: ["in review", "review", "code review"],
  UI_DONE: ["ui done"],
  DONE: ["done", "complete", "completed", "closed", "resolved"],
};
/** Finished, but not because it was done. Never chosen for someone. */
const GIVEN_UP = /won.?t|cancel|reject|declin|duplicate|abandon|invalid|obsolete/i;

export interface StatusOption {
  name: string;
  /** Where it counts as on our board. */
  status: string;
}

export type StatusChoice =
  | { kind: "pick"; name: string }
  /** It's there already, or as near as this tool gets ("In review" on a To do, Doing, Done board). */
  | { kind: "nothing" }
  | { kind: "none" }
  | { kind: "several"; names: string[] };

/** Which of the places an item can go stands for ours. A picked name is in lower case. */
export function chooseStatus(now: string, desired: string, options: readonly StatusOption[]): StatusChoice {
  if (now === desired) return { kind: "nothing" };
  const usable = options.filter((o) => desired !== "DONE" || !GIVEN_UP.test(o.name));
  let fits = usable.filter((o) => o.status === desired);
  if (!fits.length) {
    if (CATEGORY[now] === CATEGORY[desired]) return { kind: "nothing" };
    fits = usable.filter((o) => CATEGORY[o.status] === CATEGORY[desired]);
  }
  if (!fits.length) return { kind: "none" };
  const names = [...new Set(fits.map((o) => o.name.toLowerCase()))];
  const wanted = names.length === 1 ? names[0] : [...(USUAL[desired] ?? []), ...Object.values(USUAL).flat()].find((n) => names.includes(n));
  return wanted === undefined ? { kind: "several", names: [...new Set(fits.map((o) => o.name))].slice(0, 4) } : { kind: "pick", name: wanted };
}

/**
 * Lists, sections and statuses that are only names, as places a card could go: where the team has
 * said each one belongs, then what its words say. One that says nothing ("Resources") is left out:
 * it's shown under To do, but a card moved to To do shouldn't land in it.
 */
export function namedOptions(places: readonly { name: string; status: string; sure?: boolean }[], config: unknown): StatusOption[] {
  const said = parseStatusMap(config);
  return places.flatMap(({ name, status, sure }) => {
    const chosen = said.get(statusKey(name));
    return chosen || sure || statusGuess(name) !== null ? [{ name, status: chosen ?? status }] : [];
  });
}

/** Why a card couldn't be moved, in words for the team. `place` is what the tool calls one ("list"). */
export function whyNotMoved(choice: Extract<StatusChoice, { kind: "none" | "several" }>, desired: string, label: string, place: string, places: string): string {
  return choice.kind === "none" ? `${label} has no ${place} for ${statusLabel(desired)}.` : `${label} has more than one ${place} for ${statusLabel(desired)} (${choice.names.join(", ")}). Move it in ${label}, or say where its ${places} go.`;
}

// ── Labels ───────────────────────────────────────────────────────────────────────────────────────

type LabelKind = "status" | "priority";
const NEUTRAL: Record<LabelKind, string> = { status: "TODO", priority: "MEDIUM" };
/** A label that says only this, best first. */
const LABEL_WORDS: Record<LabelKind, Record<string, string[]>> = {
  status: { BACKLOG: ["backlog"], TODO: ["to do", "todo"], DOING: ["in progress", "doing", "wip"], IN_REVIEW: ["in review", "needs review", "qa"] },
  priority: { HIGH: ["high", "p1", "urgent", "highest", "critical", "p0"], MEDIUM: ["medium", "normal", "p2"], LOW: ["low", "p3", "lowest", "p4"] },
};
/** These mean other things on their own (a "minor" release), so they need "priority" beside them. */
const PRIORITY_ONLY: Record<string, string[]> = { HIGH: ["blocker"], MEDIUM: [], LOW: ["minor", "trivial"] };

/**
 * What a label says, if that is ALL it says: "Priority: High" and "P1", but not "high traffic".
 * Only these are ever put on or taken off: a label with other words in it is there for other reasons.
 */
export function labelMeaning(kind: LabelKind, name: string): { value: string; rank: number } | null {
  const words = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const about = kind === "status" ? /^(status|state|workflow|stage) | (status)$/ : /^(priority|prio|severity) | (priority|prio)$/;
  const bare = words.replace(about, "").trim();
  for (const [value, names] of Object.entries(LABEL_WORDS[kind])) {
    const rank = [...names, ...(kind === "priority" && bare !== words ? PRIORITY_ONLY[value] : [])].indexOf(bare);
    if (rank >= 0) return { value, rank };
  }
  return null;
}

export type LabelPlan = { add: string[]; remove: string[] } | { asIs: true } | { why: string };

/**
 * The labels to put on and take off so that an item reads as `want`. `read` is how its adapter
 * reads a set of labels. With no such label to use, it stays as it is: we don't add labels to a
 * client's tool.
 */
export function planLabels(kind: LabelKind, want: string, on: readonly string[], available: readonly string[], read: (labels: string[]) => string): LabelPlan {
  const ranked = available.flatMap((name) => {
    const m = labelMeaning(kind, name);
    return m?.value === want ? [{ name, rank: m.rank }] : [];
  });
  const pick = ranked.sort((a, b) => a.rank - b.rank)[0]?.name;
  const neutral = want === NEUTRAL[kind];
  if (!pick && !neutral) return { asIs: true };
  const ours = on.filter((l) => labelMeaning(kind, l));
  const remove = ours.filter((l) => l !== pick);
  const add = pick && !on.includes(pick) && (!neutral || ours.length) ? [pick] : [];
  const after = [...on.filter((l) => !remove.includes(l)), ...add];
  if (read(after) === want) return { add, remove };
  const culprit = after.find((l) => !labelMeaning(kind, l) && read([l]) !== NEUTRAL[kind]);
  return { why: culprit ? `Its “${culprit}” label decides this there. Change it there.` : "Its labels there say otherwise. Change them there." };
}

