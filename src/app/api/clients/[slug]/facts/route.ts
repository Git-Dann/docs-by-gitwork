import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import type { ClientFactsResponse } from "@/lib/client-facts";
import { isExternalRole } from "@/types/auth";
import { ForbiddenError, getEffectiveUserOrNull, type EffectiveUser } from "@/server/auth/effective-user";
import { assertClientReader, assertClientWriter } from "@/server/client-write-access";
import { requireClientIdForSlug } from "@/server/clients-scope";
import { canSeeFactPrices, listClientFacts, setFactHidden } from "@/server/client-facts/read";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** Internal only (§374): a guest never sees the team's notes on a client, even one they can open. */
function assertInternal(user: EffectiveUser | null): void {
  if (user && isExternalRole(user.role)) throw new ForbiddenError("Facts and decisions are for the team only.");
}

/**
 * GET /api/clients/{slug}/facts: the client's fact sheet and decisions log, newest first, earlier
 * (replaced) ones included, hidden ones too so they can be put back. Facts that carry money are
 * left out for anyone who can't see costs, rates or financials.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { slug } = await context.params;
    await assertClientReader(request, slug);
    const user = await getEffectiveUserOrNull(request);
    assertInternal(user);
    const clientId = await requireClientIdForSlug(slug, request);
    const workspaceId = await workspaceIdForRequest(request);
    const { facts, pricedHidden } = await listClientFacts(workspaceId, clientId, { canSeePrices: canSeeFactPrices(user), includeHidden: true });
    const body: ClientFactsResponse = { facts, pricedHidden, canHide: true };
    return apiOk(body);
  } catch (error) {
    return fromError(error);
  }
}

const patchSchema = z.object({ id: z.string().min(1).max(64), hidden: z.boolean() }).strict();

/** PATCH /api/clients/{slug}/facts `{ id, hidden }`: mark a fact wrong, or put it back. */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { slug } = await context.params;
    await assertClientWriter(request, slug);
    const user = await getEffectiveUserOrNull(request);
    assertInternal(user);
    const { id, hidden } = patchSchema.parse(await request.json());
    const clientId = await requireClientIdForSlug(slug, request);
    const workspaceId = await workspaceIdForRequest(request);
    const fact = await setFactHidden(workspaceId, clientId, id, hidden, { userId: user?.id ?? null, canSeePrices: canSeeFactPrices(user) });
    if (!fact) return apiError("Fact not found", 404);
    return apiOk({ fact });
  } catch (error) {
    return fromError(error);
  }
}
