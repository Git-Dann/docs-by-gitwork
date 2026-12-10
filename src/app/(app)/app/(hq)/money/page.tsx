import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { isSuperAdmin } from "@/types/auth";
import { MoneyWorkspace } from "@/components/money/money-workspace";

export const dynamic = "force-dynamic";

/**
 * Money: Super Admins and people granted `clients.viewFinancials` (e.g. Siân). Read live from the
 * membership, not the token, so revoking the grant takes effect at once. Anyone else gets a 404.
 */
export default async function MoneyPage() {
  const session = await auth();
  const member = await findSessionMembership(session?.user);
  const role = member?.role ?? "";
  const perms = Array.isArray(member?.permissions) ? (member.permissions as unknown[]) : [];
  if (!isSuperAdmin(role) && !perms.includes("clients.viewFinancials")) notFound();

  // The title bar and HQ's header come from the (hq) layout (§286).
  return <MoneyWorkspace />;
}
