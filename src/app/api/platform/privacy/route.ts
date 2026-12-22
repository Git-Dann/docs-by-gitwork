/**
 * GET  /api/platform/privacy?status=open|all — every data-protection request, open ones first by
 *      due date (CLAUDE.md §425).
 * POST /api/platform/privacy { email, kind, details?, receivedAt? } — log a request that arrived
 *      by email. Platform admins only.
 */

import { apiOk, fromError } from "@/lib/api-response";
import { manualPrivacyRequestSchema } from "@/lib/privacy-requests";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { listPrivacyRequests, logEmailedPrivacyRequest } from "@/server/privacy/requests";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const status = new URL(request.url).searchParams.get("status") === "all" ? "all" : "open";
    return apiOk({ requests: await listPrivacyRequests({ status }) });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requirePlatformAdmin(request);
    const body = manualPrivacyRequestSchema.parse(await request.json());
    const made = await logEmailedPrivacyRequest(admin.id, body);
    return apiOk({ id: made.id, dueAt: made.dueAt.toISOString() }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
