/**
 * GET /api/platform/workspaces/[id]/export — everything that belongs to one business, as a
 * streamed zip: a .jsonl per table, stored files (Press .docx, receipts, uploads) as files, and a
 * manifest of what was left out (secrets, caches) and why. Platform admins only (§369).
 *
 * The audit entry is written when the archive is complete, so a download that was cut off doesn't
 * count as the export a deletion asks for.
 */

import { apiError, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { recordAuditEntry } from "@/server/audit-log";
import { prisma } from "@/lib/prisma";
import { workspaceExportStream } from "@/server/platform/workspace-data";

export const dynamic = "force-dynamic";
// A large business takes a while to stream.
export const maxDuration = 900;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const workspace = await prisma.workspace.findUnique({ where: { id }, select: { id: true, name: true, slug: true } });
    if (!workspace) return apiError("Business not found", 404);

    const stream = workspaceExportStream(workspace, {
      exportedBy: actor.email,
      onDone: (summary) =>
        recordAuditEntry({
          workspaceId: workspace.id,
          actorId: actor.id,
          action: "platform.workspace.exported",
          target: `workspace.${workspace.slug}`,
          after: { rows: Object.values(summary.rows).reduce((a, b) => a + b, 0), tables: Object.keys(summary.rows).length, files: summary.files, fileBytes: summary.fileBytes },
        }),
    });
    const day = new Date().toISOString().slice(0, 10);
    return new Response(stream, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="foundry-${workspace.slug}-${day}.zip"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
