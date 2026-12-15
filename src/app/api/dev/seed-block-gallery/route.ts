import { Prisma } from "@prisma/client";
import { requirePlatformAdminOrServerKey } from "@/server/platform/admin";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { DEFAULT_PROPOSAL_METADATA } from "@/lib/default-template";
import { prisma } from "@/lib/prisma";
import { demoSeedTarget, ensureDemoWorkspace } from "@/server/platform/demo-workspace";
import { allocateDocumentNumber } from "@/server/documents";
import {
  BLOCK_GALLERY_CLIENT,
  BLOCK_GALLERY_COSTS,
  BLOCK_GALLERY_PHASES,
  BLOCK_GALLERY_TITLE,
  buildBlockGallery,
} from "@/server/documents/block-gallery";
import { proposalInclude, serializeProposal } from "@/server/proposals";

export const dynamic = "force-dynamic";

/**
 * Create the block gallery — one real document containing every block Docs can render.
 *
 * It is a NORMAL document, not a special view: same table, same editor, same PDF, same public
 * share. That is the whole point. A gallery rendered by a bespoke page would prove the blocks
 * work on that page and nothing about the one clients actually receive.
 *
 * Idempotent — it deletes its own previous copy first (matched on the title), so it can be
 * re-run after a block changes without collecting duplicates in the Docs list.
 */
export async function POST(request: Request) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    const actor = await requirePlatformAdminOrServerKey(request);

    // Into Demo Co (§366): an invented client's proposal in Gitwork's Docs reached Money,
    // Dispatch and the knowledge index.
    const workspace = await ensureDemoWorkspace(actor?.id ?? null);
    // A document needs an owner: the caller, else Demo Co's longest-standing member.
    const ownerId =
      actor?.id ??
      (
        await prisma.workspaceMember.findFirst({
          where: { workspaceId: workspace.id, ...ACTIVE_MEMBER },
          orderBy: { createdAt: "asc" },
          select: { userId: true },
        })
      )?.userId;
    if (!ownerId) return apiError("Make Demo Co from Platform first, so the gallery has an owner.", 409);

    await prisma.document.deleteMany({
      where: { workspaceId: workspace.id, title: BLOCK_GALLERY_TITLE },
    });

    const sections = buildBlockGallery();
    const documentNumber = await allocateDocumentNumber(workspace.id, "PROPOSAL");

    const document = await prisma.document.create({
      data: {
        workspaceId: workspace.id,
        ownerId,
        documentType: "PROPOSAL",
        documentNumber,
        status: "DRAFT",
        title: BLOCK_GALLERY_TITLE,
        productName: "Foundry Docs",
        clientName: BLOCK_GALLERY_CLIENT,
        summary: "Every block Docs can render, with sample content.",
        version: "v1.0",
        metadata: { ...DEFAULT_PROPOSAL_METADATA, client: BLOCK_GALLERY_CLIENT },
        sections: {
          create: sections.map((section) => ({
            key: section.key,
            title: section.title,
            description: section.description ?? null,
            sortOrder: section.sortOrder,
            isVisible: section.isVisible,
            data: section.data as unknown as Prisma.InputJsonValue,
          })),
        },
        // `costing` and `timeline` render THESE, not their own data — without them both blocks
        // would be in the gallery and blank on the page.
        costLineItems: {
          create: BLOCK_GALLERY_COSTS.map((item) => ({
            category: item.category,
            itemName: item.itemName,
            description: item.description,
            quantity: new Prisma.Decimal(item.quantity),
            unitCost: new Prisma.Decimal(item.unitCost),
            subtotal: new Prisma.Decimal(item.subtotal),
            costKind: item.costKind,
            sortOrder: item.sortOrder,
          })),
        },
        timelinePhases: {
          create: BLOCK_GALLERY_PHASES.map((phase) => ({
            name: phase.name,
            duration: phase.duration,
            summary: phase.summary,
            deliverables: phase.deliverables,
            sortOrder: phase.sortOrder,
            viewMode: phase.viewMode,
          })),
        },
      },
      include: proposalInclude,
    });

    return apiOk(
      {
        proposal: serializeProposal(document),
        blockCount: sections.length,
        href: `/app/docs/${document.id}`,
        ...demoSeedTarget(workspace.id, actor),
      },
      { status: 201 },
    );
  } catch (error) {
    return fromError(error);
  }
}
