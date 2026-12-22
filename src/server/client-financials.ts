/**
 * A client's money fields, and how they are kept from people who can't see them (§428).
 *
 * The rule is the list's: `canViewClientFinancials` (Super Admin, or `clients.viewFinancials`).
 * Portal's list always blanked the retainer for everyone else; the client page's own endpoint
 * didn't, so anyone who could open a client (a developer assigned to it) read its retainer, its
 * lead value and the last four digits of its bank account. Kept pure (no Prisma) so the route,
 * the MCP and the tests share one list of what counts as money.
 */

/** Every field on a client record that only financial viewers see. */
export const CLIENT_FINANCIAL_FIELDS = [
  "retainerDays",
  "retainerDaysUsed",
  "leadValue",
  "leadValueCurrency",
  "bank",
] as const;

type FinancialField = (typeof CLIENT_FINANCIAL_FIELDS)[number];

/** The record with every money field set to null. Other fields are untouched; a field the
 *  record doesn't carry is left absent rather than added. */
export function withoutClientFinancials<T extends object>(client: T): T {
  const out = { ...client } as Record<string, unknown>;
  for (const key of CLIENT_FINANCIAL_FIELDS) {
    if (key in out) out[key] = null;
  }
  return out as T;
}

/**
 * An update body without the money fields, for someone who can't see them.
 *
 * Dropped, not refused: the Edit client form sends `retainerDays` on every save, and for a
 * viewer who was given null it sends null. Refusing would break their save; honouring it would
 * wipe a retainer they were never shown.
 */
export function withoutClientFinancialInput<T extends object>(input: T): Omit<T, FinancialField> {
  const out = { ...input } as Record<string, unknown>;
  for (const key of CLIENT_FINANCIAL_FIELDS) delete out[key];
  return out as Omit<T, FinancialField>;
}
