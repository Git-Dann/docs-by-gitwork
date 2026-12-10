/**
 * A client's name for a page title, looked up in the signed-in person's own workspace (§270).
 *
 * The Portal and project pages named their tab with `getClientNameBySlug(slug)`, which with no
 * workspace reads Gitwork's, so another business's page could be titled with Gitwork's client of
 * the same slug. No membership, no name.
 */

import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { getClientNameBySlug } from "@/server/clients";

export async function sessionClientName(slug: string): Promise<string | null> {
  const session = await auth();
  const member = await findSessionMembership(session?.user);
  if (!member) return null;
  return getClientNameBySlug(slug, member.workspaceId);
}
