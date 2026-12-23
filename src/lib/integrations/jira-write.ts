/**
 * Choosing how a Foundry change is made in Jira (CLAUDE.md §447). Pure.
 *
 * ⚠️ Status isn't a field in Jira: an issue is moved along a transition its workflow allows from
 * where it is. One step only. Chaining steps to get somewhere could set off the client's own
 * automations along the way, so what one step can't reach is left for a person.
 */

import { mapJiraPriority, mapJiraStatus, type JiraMappingConfig } from "@/lib/integrations/jira-map";

export interface JiraTransition {
  id: string;
  name: string;
  to: Record<string, unknown>;
  /** Fields Jira insists on for this move. */
  needs: string[];
}

export type StatusPlan = { kind: "move"; transitionId: string } | { kind: "nothing" } | { kind: "refused"; why: string };

type Category = "new" | "indeterminate" | "done";
const CATEGORY: Record<string, Category> = { BACKLOG: "new", TODO: "new", DOING: "indeterminate", IN_REVIEW: "indeterminate", UI_DONE: "indeterminate", DONE: "done" };
const LABEL: Record<string, string> = { BACKLOG: "Backlog", TODO: "To do", DOING: "Doing", IN_REVIEW: "In review", UI_DONE: "UI done", DONE: "Done" };
/** What teams call each one, best first, for when a workflow has several. */
const USUAL: Record<string, string[]> = {
  BACKLOG: ["backlog"],
  TODO: ["to do", "todo", "open", "selected for development", "ready"],
  DOING: ["in progress", "doing", "in development"],
  IN_REVIEW: ["in review", "review", "code review"],
  UI_DONE: ["ui done"],
  DONE: ["done", "complete", "completed", "closed", "resolved"],
};
/** Finished, but not because it was done. Never chosen for someone. */
const GIVEN_UP = /won.?t|cancel|reject|declin|duplicate|abandon|invalid|obsolete/i;

const nameOf = (s: Record<string, unknown>) => (typeof s.name === "string" ? s.name : "");

export function planStatus(current: Record<string, unknown>, desired: string, transitions: readonly JiraTransition[], config: JiraMappingConfig = {}): StatusPlan {
  const now = mapJiraStatus(current, config);
  if (now === desired) return { kind: "nothing" };
  const usable = transitions.filter((t) => desired !== "DONE" || !GIVEN_UP.test(nameOf(t.to)));
  let options = usable.filter((t) => mapJiraStatus(t.to, config) === desired);
  if (!options.length) {
    // The workflow has no such step. "In review" on a To do / In progress / Done board is still
    // In progress, so if Jira is already there, there's nothing to say.
    if (CATEGORY[now] === CATEGORY[desired]) return { kind: "nothing" };
    options = usable.filter((t) => CATEGORY[mapJiraStatus(t.to, config)] === CATEGORY[desired]);
  }
  const from = nameOf(current) || "where it is";
  const target = LABEL[desired] ?? desired;
  if (!options.length) return { kind: "refused", why: `Jira's workflow can't move this from ${from} to ${target} in one step.` };

  const names = [...new Set(options.map((t) => nameOf(t.to).toLowerCase()))];
  const wanted = names.length === 1 ? names[0] : [...(USUAL[desired] ?? []), ...Object.values(USUAL).flat()].find((n) => names.includes(n));
  if (wanted === undefined) {
    return { kind: "refused", why: `Jira has more than one status for ${target} (${[...new Set(options.map((t) => nameOf(t.to)))].slice(0, 4).join(", ")}). Move it in Jira.` };
  }
  const steps = options.filter((t) => nameOf(t.to).toLowerCase() === wanted);
  const free = steps.find((t) => !t.needs.length);
  if (!free) return { kind: "refused", why: `Jira asks for ${steps[0].needs.slice(0, 3).join(", ")} when moving this to ${nameOf(steps[0].to)}. Move it in Jira.` };
  return { kind: "move", transitionId: free.id };
}

const USUAL_PRIORITY: Record<string, string[]> = { HIGH: ["high", "highest"], MEDIUM: ["medium", "normal"], LOW: ["low", "lowest"] };

/** Which of the priorities this issue may have stands for ours; null when none does. */
export function pickPriority(desired: string, allowed: readonly { id: string; name: string }[], config: JiraMappingConfig = {}): string | null {
  const fits = allowed.filter((p) => mapJiraPriority({ name: p.name }, config) === desired);
  // mapJiraPriority calls anything it doesn't know Medium, so a name has to earn it here.
  const known = desired === "MEDIUM" ? fits.filter((p) => USUAL_PRIORITY.MEDIUM.includes(p.name.toLowerCase()) || Object.hasOwn(config.priorities ?? {}, p.name.toLowerCase())) : fits;
  for (const n of USUAL_PRIORITY[desired] ?? []) {
    const hit = known.find((p) => p.name.toLowerCase() === n);
    if (hit) return hit.id;
  }
  return known[0]?.id ?? null;
}
