/**
 * The money on a client record: the retainer, the lead's value and the bank summary (§429). Portal's list already blanks
 * the retainer for anyone without `clients.viewFinancials` (`includeFinancials`), but the detail
 * endpoint returned the whole record, so anyone who could open a client could read them there.
 *
 * Reads are blanked; writes from someone who can't see the figures drop them, because the edit
 * form sends every field back on save, and a blanked field would otherwise clear the real one.
 */

export const CLIENT_FINANCIAL_FIELDS = [
  "retainerDays",
  "retainerDaysUsed",
  "retainerPeriodMonth",
  "leadValue",
  "leadValueCurrency",
  // The bank summary (on file, currency, last four digits) the client page shows (§429).
  "bank",
] as const;

type FinancialKey = (typeof CLIENT_FINANCIAL_FIELDS)[number];

/** A copy with every financial field present set to null. */
export function blankClientFinancials<T extends object>(record: T): T {
  const out = { ...record } as Record<string, unknown>;
  for (const key of CLIENT_FINANCIAL_FIELDS) if (key in out) out[key] = null;
  return out as T;
}

/** A copy of an update with the financial fields left out, so they stay as they are. */
export function withoutClientFinancials<T extends object>(input: T): Omit<T, FinancialKey> {
  const out = { ...input } as Record<string, unknown>;
  for (const key of CLIENT_FINANCIAL_FIELDS) delete out[key];
  return out as Omit<T, FinancialKey>;
}
