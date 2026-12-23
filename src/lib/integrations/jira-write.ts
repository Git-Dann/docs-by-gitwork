/**
 * Choosing how a Foundry change is made in Jira (CLAUDE.md §447). Pure.
 *
 * ⚠️ Status isn't a field in Jira: an issue is moved along a transition its workflow allows from
 * where it is. One step only. Chaining steps to get somewhere could set off the client's own
 * automations along the way, so what one step can't reach is left for a person.
 */

import { mapJiraPriority, mapJiraStatus, type JiraMappingConfig } from "@/lib/integrations/jira-map";
import { chooseStatus, statusLabel } from "@/lib/integrations/write-back";

export interface JiraTransition {
  id: string;
  name: string;
  to: Record<string, unknown>;
  /** Fields Jira insists on for this move. */
  needs: string[];
}

export type StatusPlan = { kind: "move"; transitionId: string } | { kind: "nothing" } | { kind: "refused"; why: string };

const nameOf = (s: Record<string, unknown>) => (typeof s.name === "string" ? s.name : "");

export function planStatus(current: Record<string, unknown>, desired: string, transitions: readonly JiraTransition[], config: JiraMappingConfig = {}): StatusPlan {
  const now = mapJiraStatus(current, config);
  const target = statusLabel(desired);
  const choice = chooseStatus(now, desired, transitions.map((t) => ({ name: nameOf(t.to), status: mapJiraStatus(t.to, config) })));
  if (choice.kind === "nothing") return choice;
  if (choice.kind === "none") return { kind: "refused", why: `Jira's workflow can't move this from ${nameOf(current) || "where it is"} to ${target} in one step.` };
  if (choice.kind === "several") return { kind: "refused", why: `Jira has more than one status for ${target} (${choice.names.join(", ")}). Move it in Jira.` };
  const steps = transitions.filter((t) => nameOf(t.to).toLowerCase() === choice.name);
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
