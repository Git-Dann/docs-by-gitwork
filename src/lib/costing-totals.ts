/**
 * The costing block's summary (Subtotal, Discount, VAT, Grand total), worked in pence with each
 * step rounded, so the rows shown always add up: unrounded floats once showed a subtotal of
 * £100.05, a 10% discount and 20% VAT whose displayed figures were a penny off the total (§430).
 */
export interface CostingTotals {
  subtotal: number;
  discountAmount: number;
  taxValue: number;
  total: number;
}

/** toFixed first absorbs float error (1.005 * 100 is 100.49999…). */
const roundP = (n: number) => Math.round(Number(n.toFixed(6)));
const toPence = (pounds: number) => roundP((Number.isFinite(pounds) ? pounds : 0) * 100);

export function costingTotals(lineSubtotals: number[], discountPercent: number, taxRate: number): CostingTotals {
  const subP = lineSubtotals.reduce((s, v) => s + toPence(v), 0);
  const pct = Math.min(Math.max(Number.isFinite(discountPercent) ? discountPercent : 0, 0), 100);
  const discountP = roundP((subP * pct) / 100);
  const discountedP = Math.max(subP - discountP, 0);
  const rate = Number.isFinite(taxRate) ? taxRate : 0;
  const taxP = roundP((discountedP * rate) / 100);
  return {
    subtotal: subP / 100,
    discountAmount: discountP / 100,
    taxValue: taxP / 100,
    total: (discountedP + taxP) / 100,
  };
}
