/**
 * GET /api/workspace-export/[token] — a business waiting to be deleted downloads everything it
 * has (CLAUDE.md §420). The link is emailed to its owner when deletion is asked for and works
 * until the day it goes; restoring the business, or asking again, makes a new one. The signed
 * token is the credential (src/server/platform/deletion.ts), so this is in the middleware's
 * public list: the business is suspended and its people can't sign in to fetch it.
 *
 * The same zip as Platform's export (src/server/platform/workspace-data.ts). Each completed
 * download is logged in the business's own audit log.
 */

import { apiError, fromError } from "@/lib/api-response";
import { recordAuditEntry } from "@/server/audit-log";
import { workspaceExportStream } from "@/server/platform/workspace-data";
import { workspaceForExportToken } from "@/server/platform/deletion";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const workspace = await workspaceForExportToken(token);
    if (!workspace) return apiError("This link has expired or is no longer valid.", 404);

    const stream = workspaceExportStream(workspace, {
      exportedBy: "the business's deletion export link",
      onDone: (summary) =>
        recordAuditEntry({
          workspaceId: workspace.id,
          actorId: null,
          action: "workspace.export.downloaded",
          target: `workspace.${workspace.slug}`,
          after: { rows: Object.values(summary.rows).reduce((a, b) => a + b, 0), files: summary.files },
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
