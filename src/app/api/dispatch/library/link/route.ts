import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { addLinkToLibrary } from "@/server/dispatch/library";

export const dynamic = "force-dynamic";
// A slow page (20s cap) plus a long PDF behind a link, read like an upload.
export const maxDuration = 120;

const schema = z
  .object({
    url: z.string().trim().min(4).max(2000),
    title: z.string().trim().max(200).optional(),
    audience: z.enum(["admins", "everyone"]).default("admins"),
    clientId: z.string().min(1).max(40).nullable().optional(),
    group: z.string().max(60).nullable().optional(),
  })
  .strict();

/**
 * POST /api/dispatch/library/link { url, title?, audience, clientId? } — add a web page as a
 * source of truth (§303). It's fetched now (SSRF-guarded), read like an upload, and fetched again
 * every week. The same address again fetches the one already there. Super Admin, like uploads.
 */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const body = schema.parse(await req.json());
    const out = await addLinkToLibrary({ workspaceId: user.workspaceId, userId: user.id, ...body });
    if (out.kind === "refused") return apiError(out.reason, 400);
    await recordAuditEntry({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: "dispatch.library_link",
      target: out.file.id,
      after: { title: out.file.title, sourceUrl: out.file.sourceUrl, audience: out.file.audience, clientId: out.file.client?.id ?? null, status: out.file.status, again: out.again },
    });
    return apiOk({ file: out.file, again: out.again });
  } catch (err) {
    return fromError(err);
  }
}
