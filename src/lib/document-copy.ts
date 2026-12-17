// What a copied document keeps of the original's metadata (§409). Pure, so it can be tested alone.

/**
 * What a copy keeps of the original's metadata: everything but the facts that belong to the
 * original alone (who prepared it, sign-offs, and an invoice's paid and due dates).
 */
export function metadataForCopy(metadata: unknown, owner: string | null): Record<string, unknown> {
  const m = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? { ...(metadata as Record<string, unknown>) } : {};
  delete m.pressSuitePaidAt;
  delete m.pressSuiteDueAt;
  delete m.pressSuiteSentAt;
  return {
    ...m,
    ...(owner ? { owner } : {}),
    productSignOff: false,
    techSignOff: false,
    approvalChecked: false,
  };
}

