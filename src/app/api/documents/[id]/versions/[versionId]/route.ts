/**
 * GET /api/documents/[id]/versions/[versionId] — fetch a single frozen version snapshot.
 *
 * Returns the full sections + cost + timeline JSON arrays so the client can render the
 * historical doc state side-by-side with the current one. Someone without docs.viewCosts gets
 * the snapshot with its costs blanked, as the live document is (documents-load.ts): a version
 * must not be a back door to the money.
 */

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { getDocumentVersion } from "@/server/document-versions";
import { requireRowOfDocument } from "@/server/documents-scope";
import { requireViewableDocument } from "@/server/documents-load";
import { canViewCosts, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { blankCostingData } from "@/server/proposals";

interface RouteContext {
  params: Promise<{ id: string; versionId: string }>;
}

/** The snapshot with its cost lines dropped and the costing section's money blanked. */
function versionWithoutCosts<T extends { costSnapshot: unknown; sectionsSnapshot: unknown }>(version: T): T {
  const sections = Array.isArray(version.sectionsSnapshot)
    ? version.sectionsSnapshot.map((s: unknown) =>
        s && typeof s === "object" && (s as { key?: unknown }).key === "costing"
          ? { ...(s as Record<string, unknown>), data: blankCostingData((s as { data?: unknown }).data) }
          : s,
      )
    : version.sectionsSnapshot;
  return { ...version, costSnapshot: [], sectionsSnapshot: sections } as T;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id, versionId } = await context.params;
    const actor = await getEffectiveUserOrNull(request);
    // Workspace, visibility and doc type (§430): a version is the document, so the same gates.
    await requireViewableDocument(id, actor);
    await requireRowOfDocument("version", versionId, id);
    const version = await getDocumentVersion(versionId);
    if (!version) return apiError("Version not found", 404);
    const showCosts = actor ? canViewCosts(actor) : true;
    return apiOk({ version: showCosts ? version : versionWithoutCosts(version) });
  } catch (error) {
    return fromError(error);
  }
}
