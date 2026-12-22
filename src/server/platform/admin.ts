/**
 * Who may use the Platform console: Gitwork's platform operators.
 *
 * This is NOT a workspace role. Once other businesses are on Foundry, each has its
 * own Super Admins, and none of them may see across businesses. Platform admin is a
 * flag on the User (`isPlatformAdmin`) plus the seed list below, so Dan and Harry
 * have it without a database write on the day this ships.
 *
 * Checked live against the database on every request (never from the session token),
 * and only for an ACTIVE member: archiving someone's Gitwork membership removes their
 * platform access with it, through the same revocation requireAuthedUser enforces.
 */

import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { ForbiddenError, requireAuthedUser, type EffectiveUser } from "@/server/auth/effective-user";

import { isPlatformAdminRecord } from "@/server/platform/admin-record";
export { PLATFORM_ADMIN_EMAILS, isPlatformAdminRecord } from "@/server/platform/admin-record";

/** The caller, if they are a platform admin; otherwise throws (403, or 401 with no identity). */
export async function requirePlatformAdmin(req: Request): Promise<EffectiveUser> {
  const caller = await requireAuthedUser(req);
  // §430: "view as" swaps the whole effective user, so a workspace Super Admin previewing
  // as a platform admin would otherwise inherit the platform console. The console is never
  // reached through a preview, and the check is always on the person actually signed in.
  if (caller.previewedBy) throw new ForbiddenError("Stop previewing as a teammate to use the Platform console.");
  const user = await prisma.user.findUnique({
    where: { id: caller.id },
    select: { email: true, isPlatformAdmin: true },
  });
  if (!isPlatformAdminRecord(user)) throw new ForbiddenError("Platform admins only");
  return caller;
}

/**
 * Is this request carrying the server's own env `API_KEY` (Gitwork's master key, used by the
 * staging deploy to seed demo data)? Constant-time, and false when no key is configured.
 */
export function isServerApiKeyCall(req: Request): boolean {
  const apiKey = (process.env.API_KEY ?? "").trim(); // never the NEXT_PUBLIC_ copy (§353)
  if (!apiKey) return false;
  const header = req.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  // Compared as it is, in constant time (§430). It used to be hashed first only to give both
  // sides one length; the key is high-entropy, so hashing added nothing, and it read to code
  // scanning as a weakly hashed password. Only the length can leak, and it is not the secret.
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(apiKey, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * The gate on every `/api/dev/**` route (§270): a platform admin, or the server's own env API key
 * (returns null then). A workspace's Super Admin is not enough: these routes seed and repair
 * across Foundry, so they belong to the people who run it, not to any one business.
 */
export async function requirePlatformAdminOrServerKey(req: Request): Promise<EffectiveUser | null> {
  if (isServerApiKeyCall(req)) return null;
  return requirePlatformAdmin(req);
}

/** For pages and /api/account: is this user id a platform admin? Never throws. */
export async function isPlatformAdminUserId(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, isPlatformAdmin: true } });
  return isPlatformAdminRecord(user);
}
