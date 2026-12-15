/**
 * Reading and hiding a client's facts (§374). Every reader comes through here: the Portal API,
 * Dispatch's client_facts and the MCP's get_client_facts. Each query is bounded by workspace and
 * client; the caller has already checked the person may open that client.
 */

import { prisma } from "@/lib/prisma";
import type { ClientFact } from "@prisma/client";
import { visibleFacts, type ClientFactView, type FactKind } from "@/lib/client-facts";
import { canViewClientFinancials, canViewCosts, canViewRates, type EffectiveUser } from "@/server/auth/effective-user";

/** Facts read at most, per client: a fact sheet, not an archive. */
export const FACTS_READ_CAP = 300;

/**
 * May this person see facts that carry money? The knowledge layer's rule (§364): costs, rates or
 * client financials, any one is enough. A trusted API-key caller (no person) may, as everywhere.
 */
export function canSeeFactPrices(user: EffectiveUser | null): boolean {
  return !user || canViewCosts(user) || canViewRates(user) || canViewClientFinancials(user);
}

export async function listClientFacts(
  workspaceId: string,
  clientId: string,
  opts: { canSeePrices: boolean; includeHidden?: boolean; includeEarlier?: boolean },
): Promise<{ facts: ClientFactView[]; pricedHidden: number }> {
  const rows = await prisma.clientFact.findMany({
    where: {
      workspaceId,
      clientId,
      ...(opts.includeHidden ? {} : { hiddenAt: null }),
      ...(opts.includeEarlier === false ? { supersededById: null } : {}),
    },
    orderBy: [{ sourceDate: "desc" }, { createdAt: "desc" }],
    take: FACTS_READ_CAP,
  });
  const { facts, pricedHidden } = visibleFacts(rows, opts.canSeePrices);
  return { facts: facts.map(toView), pricedHidden };
}

/** Field by field, never a spread row: hiddenById and the ids of the business stay behind. */
function toView(f: ClientFact): ClientFactView {
  return {
    id: f.id,
    kind: (f.kind === "decision" ? "decision" : "fact") as FactKind,
    text: f.text,
    sourceType: f.sourceType,
    sourceId: f.sourceId,
    sourceTitle: f.sourceTitle,
    sourceDate: f.sourceDate.toISOString(),
    price: f.price,
    supersededById: f.supersededById,
    supersededAt: f.supersededAt?.toISOString() ?? null,
    hiddenAt: f.hiddenAt?.toISOString() ?? null,
  };
}

/**
 * Marks a fact wrong (hidden) or puts it back. Only a fact of this client in this workspace:
 * anything else is "not found", never a hint that it exists elsewhere. A priced fact can't be
 * touched by someone who can't see it.
 */
export async function setFactHidden(
  workspaceId: string,
  clientId: string,
  factId: string,
  hidden: boolean,
  by: { userId: string | null; canSeePrices: boolean },
): Promise<ClientFactView | null> {
  const fact = await prisma.clientFact.findFirst({ where: { id: factId, workspaceId, clientId }, select: { id: true, price: true } });
  if (!fact || (fact.price && !by.canSeePrices)) return null;
  await prisma.clientFact.updateMany({
    where: { id: fact.id, workspaceId, clientId },
    data: hidden ? { hiddenAt: new Date(), hiddenById: by.userId } : { hiddenAt: null, hiddenById: null },
  });
  const after = await prisma.clientFact.findFirst({ where: { id: fact.id, workspaceId, clientId } });
  return after ? toView(after) : null;
}
