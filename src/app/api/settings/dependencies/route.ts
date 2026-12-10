/**
 * Settings → Dependencies (§248): what Foundry runs on and what's out of date.
 *
 *   GET  → the report (cached up to 12 hours)
 *   POST → a fresh report (Refresh), at most once a minute
 *
 * Admins and Super Admins only; everyone else gets 403. Nothing here is per-workspace: it
 * describes the server itself, so there is no workspace to scope to.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { getDependencyReport } from "@/server/system/dependencies";

export const dynamic = "force-dynamic";
// Asks the registry about ~140 packages on a cold cache; give it room.
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    return apiOk(await getDependencyReport());
  } catch (err) {
    return fromError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    return apiOk(await getDependencyReport({ force: true }));
  } catch (err) {
    return fromError(err);
  }
}
