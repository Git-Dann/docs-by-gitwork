/**
 * Who may connect, sync or disconnect a client's tools: an Admin or Super Admin with access to
 * that client, signed in as themselves (the same bar as importing a client's plan, §125). A sync
 * writes to the client's whole board, so the workspace API key is refused.
 */

import { assertAtLeastAdmin, requireAuthedUser, type EffectiveUser } from "@/server/auth/effective-user";
import { assertClientAccessBySlug } from "@/server/client-assignments";
import { requireClientIdForSlug } from "@/server/clients-scope";

export async function requireIntegrationAdmin(req: Request, slug: string): Promise<{ user: EffectiveUser; clientId: string }> {
  const user = await requireAuthedUser(req);
  assertAtLeastAdmin(user);
  await assertClientAccessBySlug(user, slug);
  const clientId = await requireClientIdForSlug(slug, req);
  return { user, clientId };
}
