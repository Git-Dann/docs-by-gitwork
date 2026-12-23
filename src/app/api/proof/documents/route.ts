import { NextRequest } from "next/server";
import { assertCan, canManageDocs, canViewDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { originFrom } from "@/lib/request-origin";
import {
  createProofAccessToken,
  createProofSlug,
  createProofUrls,
  proofDocumentInclude,
  serializeProofDocument,
} from "@/server/proof";
import { proofCreateSchema } from "@/server/validators";
import { requestActor, workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canViewDocs, "list proof documents");
    const workspace = { id: await workspaceIdForRequest(request) };
    const proposalId = request.nextUrl.searchParams.get("proposalId")?.trim();

    const documents = await prisma.proofDocument.findMany({
      where: {
        workspaceId: workspace.id,
        archivedAt: null,
        ...(proposalId ? { proposalId } : {}),
      },
      orderBy: {
        lastOpenedAt: "desc",
      },
      include: proofDocumentInclude,
    });

    return apiOk({
      documents: documents.map((document) => serializeProofDocument(document)),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    // §430: creating a proof document is the same gate as editing one (PATCH), not open to any session.
    assertCan(await getEffectiveUserOrNull(request), canManageDocs, "create a proof document");
    const body = proofCreateSchema.parse(await request.json());
    const { workspace, user } = await requestActor(request);
    // §430: a proposal from another business can't be linked.
    if (body.proposalId && !(await prisma.document.findFirst({ where: { id: body.proposalId, workspaceId: workspace.id }, select: { id: true } }))) {
      return apiError("Proposal not found.", 404);
    }
    const slug = createProofSlug(body.title);
    const accessToken = createProofAccessToken();
    const { shareUrl, tokenUrl } = createProofUrls(originFrom(request), slug, accessToken);

    const document = await prisma.proofDocument.create({
      data: {
        workspaceId: workspace.id,
        ownerId: user.id,
        proposalId: body.proposalId ?? null,
        title: body.title,
        markdown: body.markdown ?? null,
        slug,
        shareUrl,
        tokenUrl,
        accessToken,
      },
      include: proofDocumentInclude,
    });

    return apiOk({ document: serializeProofDocument(document) }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
