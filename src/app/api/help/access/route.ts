/**
 * Support access: the business's consent for Foundry support to look at it, read-only
 * (CLAUDE.md §420).
 *
 *   GET                                         → the live grant, earlier ones, and the access log
 *   POST   { choice: "24h"|"7d"|"custom", customUntil?, reason? }  → give access (30 days at most)
 *   DELETE                                      → take it back now
 *
 * Reading is for the business's Admins; giving and taking back for its Super Admins
 * (checked in src/server/support-access/grants.ts). Never Gitwork's own workspace.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { grantSupportAccess, revokeSupportAccess, supportAccessState } from "@/server/support-access/grants";
import { GRANT_CHOICES } from "@/lib/support-access";

export const dynamic = "force-dynamic";

const grantSchema = z
  .object({
    choice: z.enum(GRANT_CHOICES),
    customUntil: z.string().max(40).nullable().optional(),
    reason: z.string().max(1_000).nullable().optional(),
  })
  .strict();

export async function GET(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    assertAtLeastAdmin(user);
    return apiOk(await supportAccessState(user.workspaceId));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    const input = grantSchema.parse(await request.json());
    return apiOk(await grantSupportAccess(user, input));
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    return apiOk(await revokeSupportAccess(user));
  } catch (error) {
    return fromError(error);
  }
}
