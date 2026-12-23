/**
 * Opening a wiki page from the iOS app already signed in (CLAUDE.md §442).
 *
 * The app's token only works on /api calls; a web page wants the Auth.js session cookie. So the
 * app swaps its token for a code (POST /api/me/web-session), and opens
 * /api/auth/web-session?code=… in the Safari view it shows the page in. That signs the Safari
 * view in through the `app-web-session` provider in src/auth.ts and goes to the page.
 *
 *   - 32 random bytes; only the SHA-256 is stored. It lasts a minute and works once.
 *   - The page is fixed when the code is issued, and is always a client's wiki.
 *   - Redeeming re-checks that the person is still an active member of the business the code was
 *     issued for. Nothing is created or promoted.
 */

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { findActiveMembershipIn } from "@/server/auth/home-membership";

export const WEB_SESSION_CODE_TTL_MS = 60 * 1000;

export function hashWebSessionCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** A new code for this person, cancelling any they haven't used. `nextPath` is already checked. */
export async function issueWebSessionCode(
  input: { userId: string; workspaceId: string; nextPath: string },
  now: Date = new Date(),
): Promise<{ code: string; expiresAt: Date }> {
  const code = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + WEB_SESSION_CODE_TTL_MS);
  await prisma.webSessionCode.updateMany({ where: { userId: input.userId, usedAt: null }, data: { usedAt: now } });
  await prisma.webSessionCode.create({ data: { ...input, codeHash: hashWebSessionCode(code), expiresAt } });
  return { code, expiresAt };
}

/** Who a code is for and the page it opens, without using it up. Null when it was never issued. */
export async function lookUpWebSessionCode(code: string): Promise<{ userId: string; nextPath: string } | null> {
  if (!code) return null;
  return prisma.webSessionCode.findFirst({
    where: { codeHash: hashWebSessionCode(code) },
    select: { userId: true, nextPath: true },
  });
}

/** Use a code up. Null when it is unknown, used or expired, or its person is no longer an active member. */
export async function redeemWebSessionCode(
  code: string,
  now: Date = new Date(),
): Promise<{ id: string; email: string; name: string | null; workspaceId: string } | null> {
  if (!code) return null;
  const codeHash = hashWebSessionCode(code);
  // One conditional write, so two redemptions at the same moment can't both win.
  const claimed = await prisma.webSessionCode.updateMany({
    where: { codeHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return null;
  const row = await prisma.webSessionCode.findFirst({ where: { codeHash }, select: { userId: true, workspaceId: true } });
  if (!row || !(await findActiveMembershipIn(row.userId, row.workspaceId))) return null;
  const user = await prisma.user.findUnique({ where: { id: row.userId }, select: { id: true, email: true, name: true } });
  return user ? { ...user, workspaceId: row.workspaceId } : null;
}
