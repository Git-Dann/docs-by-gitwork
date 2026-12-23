/** A document the client had answered comes back with that answer, not as a draft that was never sent. */
export function restoredStatus(doc: { acceptedAt: Date | null; declinedAt: Date | null }): "ACCEPTED" | "DECLINED" | "DRAFT" {
  const { acceptedAt, declinedAt } = doc;
  if (acceptedAt && (!declinedAt || acceptedAt >= declinedAt)) return "ACCEPTED";
  return declinedAt ? "DECLINED" : "DRAFT";
}
