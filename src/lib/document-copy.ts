// What a copied document keeps of the original's metadata (§409). Pure, so it can be tested alone.

/** The suite templates Money counts as billing, so a copy of one must not keep the marker. */
const BILLED_TEMPLATES = new Set(["invoice", "deposit-invoice", "credit-note"]);

/**
 * What a copy keeps of the original's metadata: everything but the facts that belong to the
 * original alone (who prepared it, sign-offs, the client's acceptance, an invoice's paid and due
 * dates, and which document it was raised from).
 *
 * Priced lines (`pressSuiteMoney`) are kept, as §409 decided. The suite marker (`pressSuite`) is
 * kept for a quote or any other template, so a copied quote is a new quote, but dropped for an
 * invoice or credit note: Money reads `pressSuite: "invoice"` as billing (§363), and the copy's Word
 * file still carries the original's number and lines, so keeping it billed the same invoice twice.
 * A new invoice comes from the suite or "Next invoice".
 */
export function metadataForCopy(metadata: unknown, owner: string | null): Record<string, unknown> {
  const m = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? { ...(metadata as Record<string, unknown>) } : {};
  const template = typeof m.pressSuite === "string" ? m.pressSuite : null;
  for (const key of Object.keys(m)) {
    if (key.startsWith("pressSuite") && key !== "pressSuite" && key !== "pressSuiteMoney") delete m[key];
  }
  if (template && BILLED_TEMPLATES.has(template)) delete m.pressSuite;
  delete m.acceptance;
  return {
    ...m,
    ...(owner ? { owner } : {}),
    productSignOff: false,
    techSignOff: false,
    approvalChecked: false,
  };
}

