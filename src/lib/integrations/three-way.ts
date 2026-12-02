/**
 * The per-field three-way compare behind every two-way sync (docs/jira-sync-plan.md §3.5,
 * CLAUDE.md §193). Pure.
 *
 * `base` is the value both sides last agreed on. For each field:
 *   - only the client's tool changed it   → take theirs
 *   - only Foundry changed it              → push ours (once write-back exists; until then, keep ours)
 *   - both changed it to the same value    → nothing to do, update the base
 *   - both changed it, differently         → THE CLIENT WINS: take theirs, and say what was lost
 *
 * Each field is decided on its own, so a Foundry status change and a Jira title change on the
 * same issue both survive.
 */

export type FieldValue = string | number | boolean | null;
export type FieldMap = Record<string, FieldValue>;

export interface FieldDecision {
  field: string;
  /** "take-external": write theirs into Foundry. "push-local": ours should go to them. */
  action: "take-external" | "push-local";
  /** The Foundry value that is overwritten, set only when both sides had changed it. */
  overwrittenLocal?: FieldValue;
}

export interface MergeResult {
  decisions: FieldDecision[];
  /** The new agreed values. A pushed field keeps its old base until the push succeeds. */
  nextBase: FieldMap;
}

function same(a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

export function mergeFields(input: { base: FieldMap | null; local: FieldMap; external: FieldMap }): MergeResult {
  const { local, external } = input;
  // No base yet (a record seen for the first time, or linked to an existing task): the client's
  // tool is the source, so everything it holds is taken.
  if (!input.base) {
    const decisions: FieldDecision[] = [];
    for (const field of Object.keys(external)) {
      if (!same(local[field], external[field])) decisions.push({ field, action: "take-external" });
    }
    return { decisions, nextBase: { ...external } };
  }

  const base = input.base;
  const decisions: FieldDecision[] = [];
  const nextBase: FieldMap = { ...base };
  for (const field of Object.keys(external)) {
    const theirs = external[field] ?? null;
    const ours = local[field] ?? null;
    const was = base[field] ?? null;
    const theyChanged = !same(theirs, was);
    const weChanged = !same(ours, was);

    if (!theyChanged && !weChanged) continue;
    if (theyChanged && !weChanged) {
      decisions.push({ field, action: "take-external" });
      nextBase[field] = theirs;
      continue;
    }
    if (!theyChanged && weChanged) {
      decisions.push({ field, action: "push-local" });
      continue;
    }
    // Both changed.
    if (same(theirs, ours)) {
      nextBase[field] = theirs;
      continue;
    }
    decisions.push({ field, action: "take-external", overwrittenLocal: ours });
    nextBase[field] = theirs;
  }
  return { decisions, nextBase };
}
