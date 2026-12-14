/**
 * GET /api/documents/[id]/analytics
 *
 * Per-document engagement analytics: unique/returning visitors, total views, first/last opened,
 * time-to-first-open, average visit duration, the per-section dwell heatmap, device/browser/geo
 * splits, conversion state, and a recent-visits list. Powers the editor's analytics panel and the
 * iOS document-detail screen. Read endpoint — available to any Docs-module caller; mobile
 * JWT-aware via the shared session/bearer middleware. Time per page and link clicks are only
 * returned to Admins and Super Admins (§338).
 */

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { getDocumentAnalytics, withoutPageDetail } from "@/server/document-analytics";
import { requireDocumentInWorkspace } from "@/server/documents-scope";
import { canUseBusinessSuite, getEffectiveUserOrNull } from "@/server/auth/effective-user";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const actor = await getEffectiveUserOrNull(request);
    await requireDocumentInWorkspace(id, actor);
    const analytics = await getDocumentAnalytics(id);
    if (!analytics) return apiError("Document not found", 404);
    // Time per page and link clicks are for Admins and Super Admins (§338). Everyone else who may
    // open the document keeps the headline figures they always had. A workspace API key (no
    // person) is the business itself, and sees everything.
    return apiOk({ analytics: !actor || canUseBusinessSuite(actor) ? analytics : withoutPageDetail(analytics) });
  } catch (error) {
    return fromError(error);
  }
}
