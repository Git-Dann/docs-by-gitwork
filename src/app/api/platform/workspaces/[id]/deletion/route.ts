/**
 * Deleting a business with 30 days' grace, from its page in Platform (CLAUDE.md §420).
 *
 *   POST { confirmSlug }  → schedule it: suspended now, Stripe cancelled, owner emailed an
 *                           export link, purged by the daily cron after 30 days
 *   PUT  { billing }      → restore it before then: off the list, suspension lifted, billed as
 *                           chosen ({ mode: "complimentary" } or { mode: "trial", trialEndsAt })
 *
 * Never Gitwork, never Demo Co. Platform admins only; audited. The immediate delete stays at
 * ../delete for platform admins.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { requestWorkspaceDeletion, restoreWorkspace } from "@/server/platform/deletion";

export const dynamic = "force-dynamic";

const requestSchema = z.object({ confirmSlug: z.string().trim().min(1).max(80) }).strict();
const restoreSchema = z
  .object({
    billing: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("complimentary") }).strict(),
      z.object({ mode: z.literal("trial"), trialEndsAt: z.string().min(8).max(40) }).strict(),
    ]),
  })
  .strict();

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Ctx) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const { confirmSlug } = requestSchema.parse(await request.json());
    return apiOk(await requestWorkspaceDeletion(actor, id, confirmSlug, "platform"));
  } catch (error) {
    return fromError(error);
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const { billing } = restoreSchema.parse(await request.json());
    return apiOk({ workspace: await restoreWorkspace(actor.id, id, billing) });
  } catch (error) {
    return fromError(error);
  }
}
