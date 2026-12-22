import { NextResponse } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { buildPersonalExport } from "@/server/privacy/personal-export";
import { createPrivacyRequest, auditPrivacy } from "@/server/privacy/requests";

/**
 * GET /api/account/privacy/export — "Download my data" (CLAUDE.md §425): the signed-in person's own
 * personal data as one JSON file. Never while a Super Admin is viewing as someone else: this is the
 * person's own file, and "view as" must not hand it to anyone else. Each download is kept as a
 * closed ACCESS request, the record that the right of access was met.
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    if (user.previewedBy) return apiError("Download your own data while signed in as yourself, not while viewing as someone.", 403);
    const now = new Date();
    const data = await buildPersonalExport(user.id, now);
    const made = await createPrivacyRequest({
      email: user.email,
      kind: "ACCESS",
      source: "ACCOUNT",
      userId: user.id,
      workspaceId: user.workspaceId,
      status: "DONE",
      resolution: "Downloaded by the person from Settings.",
      now,
    });
    await auditPrivacy({ workspaceId: user.workspaceId, actorId: user.id, action: "privacy.export.downloaded", requestId: made.id });
    const day = now.toISOString().slice(0, 10);
    return new NextResponse(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="foundry-my-data-${day}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
