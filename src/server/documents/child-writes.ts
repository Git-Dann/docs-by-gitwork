/**
 * Reconciling a document's id-keyed child rows (cost line items, timeline phases, links).
 *
 * These were written delete-all-then-recreate on every save, and for timeline phases that was a
 * real defect rather than merely wasteful: a payment-schedule row inside the costing block stores
 * `timelinePhaseId`, and `cost-breakdown-table` resolves it with `phases.find(p => p.id === …)`.
 * Recreating the phases minted new cuids, so every autosave silently broke the link between a
 * payment row and its phase — the row kept its stale id and simply stopped matching anything.
 *
 * Same class of bug the sections path already fixed (see `section-writes.ts`, where delete-and-
 * recreate was orphaning assets and comments every 900ms). This is the generic version of that
 * plan for the three remaining collections.
 *
 * Pure, so the rules are testable without a database — which matters, because "does an id survive
 * a save" is invisible in the UI until something downstream fails to resolve it.
 */

export interface ChildWritePlan<TFields> {
  /** Rows that already exist and are kept: updated in place, so their id survives. */
  updates: Array<{ id: string; fields: TFields }>;
  /** Rows that are new. Carries the incoming id when there was one, so a client-minted id sticks. */
  creates: Array<TFields & { id?: string | undefined }>;
  /** Rows the payload no longer mentions. */
  deleteIds: string[];
}

export function planChildWrites<
  TIncoming extends { id?: string | null },
  TFields extends object,
>(
  existingIds: readonly string[],
  incoming: readonly TIncoming[],
  toFields: (item: TIncoming, index: number) => TFields,
): ChildWritePlan<TFields> {
  const existing = new Set(existingIds);
  const kept = new Set<string>();
  const plan: ChildWritePlan<TFields> = { updates: [], creates: [], deleteIds: [] };

  incoming.forEach((item, index) => {
    const fields = toFields(item, index);
    const id = item.id ?? undefined;

    if (id && existing.has(id)) {
      // The row is already there — update it rather than replacing it, so anything holding its
      // id still resolves after the save.
      kept.add(id);
      plan.updates.push({ id, fields });
      return;
    }

    // New row. An id that does not exist yet is still honoured: the client mints ids for rows it
    // creates locally, and dropping them would make the first save renumber everything the
    // operator had just linked up.
    plan.creates.push(id ? { ...fields, id } : { ...fields });
    if (id) kept.add(id);
  });

  for (const id of existing) {
    if (!kept.has(id)) plan.deleteIds.push(id);
  }

  return plan;
}
