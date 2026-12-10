import { NextRequest } from "next/server";
import { strToU8, zipSync } from "fflate";
import { apiError, fromError } from "@/lib/api-response";
import { getStarter, recordStarterUsage } from "@/server/starters";
import { assembleStarterFiles } from "@/server/starters-package";
import { assertCan, canEditStarters, canUseStarters, canViewCosts, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { getDerivedClientDetail } from "@/server/clients";
import { prisma } from "@/lib/prisma";
import { proposalInclude, serializeProposal } from "@/server/proposals";
import { getPulseScan } from "@/server/pulse";
import {
  applyMergeVariables,
  resolveClientTokens,
  resolveDocumentTokens,
  resolvePulseTokens,
} from "@/lib/starter-merge-variables";
import { requestWorkspaceId, workspaceIdForRequest } from "@/server/workspaces/scope";

// Node runtime — Buffer + server-side GitHub fetch + fflate. Anyone inside the business may
// download a starter (§288). Returns a Claude Skill `.zip` (folder + SKILL.md at the
// root) for SKILL/PROMPT, or a source/backup zip for the other types.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canUseStarters, "download starters");
    const { id } = await params;
    const starter = await getStarter(await workspaceIdForRequest(request), id);
    if (!starter) return apiError("Starter not found", 404);

    const files = await assembleStarterFiles(starter);

    // Optional live-insert: mirrors what the on-screen prompt editor resolved (session-only there,
    // never persisted here either — the stored Starter template is untouched). Only meaningful for
    // the synthesized SKILL.md (the file the editor's text becomes); mirrored starters' other files
    // are shipped verbatim regardless.
    const clientSlug = request.nextUrl.searchParams.get("clientSlug");
    const documentId = request.nextUrl.searchParams.get("documentId");
    const scanId = request.nextUrl.searchParams.get("scanId");
    // Filling a starter from a client, document or scan reads those records by id with no check
    // that this person may see them, so it's for editors only (§288). Everyone else gets the
    // starter as stored; the on-screen editor fills it through routes that check access.
    if ((clientSlug || documentId || scanId) && user && canEditStarters(user)) {
      const workspaceId = await requestWorkspaceId(user);
      const [clientDetail, document, scan] = await Promise.all([
        clientSlug ? getDerivedClientDetail(workspaceId, clientSlug) : null,
        documentId ? prisma.document.findFirst({ where: { id: documentId, workspaceId }, include: proposalInclude }) : null,
        scanId ? getPulseScan(scanId, workspaceId) : null,
      ]);
      let vars: Record<string, string> = {};
      if (clientDetail?.client) vars = { ...vars, ...resolveClientTokens(clientDetail.client) };
      if (document) {
        const showCosts = user ? canViewCosts(user) : true;
        vars = { ...vars, ...resolveDocumentTokens(serializeProposal(document, { canViewCosts: showCosts })) };
      }
      if (scan) vars = { ...vars, ...resolvePulseTokens(scan) };

      const skillPath = Object.keys(files).find((p) => p.toLowerCase() === `${starter.slug.toLowerCase()}/skill.md`);
      if (skillPath && Object.keys(vars).length > 0) {
        const raw = Buffer.from(files[skillPath]).toString("utf8");
        files[skillPath] = strToU8(applyMergeVariables(raw, vars));
      }
    }

    await recordStarterUsage(await workspaceIdForRequest(request), starter.id);

    const zip = zipSync(files);
    const filename = `${starter.slug}.zip`.replace(/[^\w.\-]+/g, "-");
    return new Response(Buffer.from(zip), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
