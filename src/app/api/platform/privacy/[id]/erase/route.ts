/**
 * POST /api/platform/privacy/[id]/erase { confirmEmail } — carry out a deletion request: remove the
 * person's account and anonymise it, leaving every business's records with that business
 * (CLAUDE.md §425, src/server/privacy/erasure.ts says exactly what). Platform admins only. The
 * admin types the request's email to confirm, as Platform's business deletion asks for the slug.
 */

import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { erasePersonForRequest } from "@/server/privacy/erasure";

export const dynamic = "force-dynamic";

const schema = z.object({ confirmEmail: z.string().trim().toLowerCase().max(320) }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requirePlatformAdmin(request);
    const { id } = await params;
    const body = schema.parse(await request.json());
    const row = await prisma.privacyRequest.findUnique({ where: { id }, select: { email: true } });
    if (!row) return apiError("Request not found", 404);
    if (body.confirmEmail !== row.email.toLowerCase()) return apiError("Type the request's email address exactly to confirm.", 400);
    return apiOk(await erasePersonForRequest(id, admin.id));
  } catch (error) {
    return fromError(error);
  }
}
