import { DocumentStatus, DocumentType, Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { applyClientNameToSections } from "@/lib/apply-client-name";
import { DEFAULT_PROPOSAL_METADATA } from "@/lib/default-template";
import { resolveDocumentOwnerName, templateOwnerName } from "@/lib/document-owner";
import { TEMPLATE_SLUG_BY_TYPE, getTemplateBlueprintsForType } from "@/lib/templates";
import { rebrandValue } from "@/lib/workspace-identity";
import { loadWorkspaceBrand } from "@/server/workspace-identity";
import { pressCoverFor } from "@/lib/doc-theme";
import { prisma } from "@/lib/prisma";
import { ensureBaseRecords } from "@/server/bootstrap";
import { requestWorkspaceId } from "@/server/workspaces/scope";
import { createWithDocumentNumber } from "@/server/documents";
import {
  allowedDocTypesForUser,
  assertCan,
  canManageDocs,
  canUseBusinessSuite,
  getEffectiveUserOrNull, canViewDocs } from "@/server/auth/effective-user";
import { createSuiteDocument } from "@/server/documents/press-suite/create";
import {
  getDefaultAssetPayload,
  getDefaultCostsPayload,
  getDefaultCtaPayload,
  getDefaultLinkPayload,
  getDefaultSectionPayload,
  getDefaultTimelinePayload,
  proposalInclude,
  proposalListSelectFor,
  serializeProposal,
  serializeProposalListItem,
} from "@/server/proposals";
import { proposalCreateSchema } from "@/server/validators";
import { buildGitworkPressTemplate } from "@/server/documents/press-template";
import { FILE_BACKED_DOC_TYPES } from "@/types/proposal";
import { docsWorkspaceId, documentVisibleWhere, starterTemplateFor } from "@/server/documents-scope";

export async function GET(request: NextRequest) {
  try {
    // ⚠️ Client documents — proposals, SLAs, SOWs. Reading them requires the Docs
    // module; a session alone was enough until a signed-in account existed that does
    // not hold it.
    assertCan(await getEffectiveUserOrNull(request), canViewDocs, "view documents");

    const searchParams = request.nextUrl.searchParams;
    const search = searchParams.get("search")?.trim();
    const status = searchParams.get("status")?.trim();
    const sort = searchParams.get("sort")?.trim() ?? "updatedAt:desc";

    // Role-scope the doc types: developers (without docs.viewAdminTypes) see only the lightweight
    // types; staff/admin/super-admin see all. The requested `documentType` is intersected with that
    // allow-list. Absent/"ALL" → every type the viewer may see; a specific type → that one if
    // allowed, else nothing (never leak admin docs).
    const user = await getEffectiveUserOrNull(request);
    const allowed = allowedDocTypesForUser(user);
    const allowedSet = new Set<string>(allowed);
    const enumTypes = new Set<string>(Object.values(DocumentType));
    const typeParam = searchParams.get("documentType")?.trim().toUpperCase();

    let documentTypeWhere: Prisma.DocumentWhereInput["documentType"];
    if (!typeParam || typeParam === "ALL") {
      documentTypeWhere = { in: allowed };
    } else if (enumTypes.has(typeParam)) {
      documentTypeWhere = allowedSet.has(typeParam)
        ? (typeParam as DocumentType)
        : { in: [] as DocumentType[] };
    } else {
      // Unknown type → 400 (not a leaked Prisma 500).
      return apiError("Invalid documentType.", 400);
    }

    const [sortField, sortDirectionRaw] = sort.split(":");
    const sortDirection = sortDirectionRaw === "asc" ? "asc" : "desc";

    const where: Prisma.DocumentWhereInput = {
      // Only the caller's own workspace's documents (multi-tenant Phase 2.2b), and of those only
      // the ones they may see (§279): their own, everyone's, and ones shared with them. ANDed, not
      // spread, because the search below has its own `OR`. Admins see all of them; each item's
      // `access` says which ones they see only as an admin, and the library rail splits on it.
      AND: [documentVisibleWhere(user)],
      workspaceId: await docsWorkspaceId(user),
      documentType: documentTypeWhere,
      ...(status && status !== "ALL" ? { status: status as DocumentStatus } : {}),
      ...(search
        ? {
            OR: [
              {
                title: {
                  contains: search,
                  mode: "insensitive",
                },
              },
              {
                clientName: {
                  contains: search,
                  mode: "insensitive",
                },
              },
              {
                productName: {
                  contains: search,
                  mode: "insensitive",
                },
              },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.DocumentOrderByWithRelationInput =
      sortField === "title"
        ? {
            title: sortDirection,
          }
        : {
            updatedAt: sortDirection,
          };

    const documents = await prisma.document.findMany({
      where,
      orderBy,
      select: proposalListSelectFor(user?.id ?? null),
    });

    return apiOk({
      proposals: documents.map((document) => serializeProposalListItem(document, user?.id ?? null)),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    assertCan(actor, canManageDocs, "create documents");
    const body = proposalCreateSchema.parse(await request.json());
    // `workspaceOwner` is the BOOTSTRAP/default workspace owner — it is NOT the caller.
    // It's only a last-resort attribution for an unattended API-key call (no session and
    // no mobile JWT → `actor` is null, which assertCan deliberately lets through). Every
    // real caller is attributed to `actor`.
    const workspace = { id: await requestWorkspaceId(actor) };

    // The business suite (§337): a Press document written from a suite template. Admins and Super
    // Admins only, and only a signed-in person: the document is written in their name.
    if (body.pressSuite) {
      if (!actor || !canUseBusinessSuite(actor)) {
        return apiError("Only Admins and Super Admins can use the business suite.", 403);
      }
      const document = await createSuiteDocument({
        workspaceId: workspace.id,
        templateId: body.pressSuite,
        ownerId: actor.id,
        author: { name: actor.name ?? actor.email, email: actor.email },
        clientId: body.clientId ?? null,
        // The schema defaults a missing title to "Untitled Proposal"; the suite names its own.
        title: body.title === "Untitled Proposal" ? undefined : body.title,
        money: body.pressSuiteMoney ?? null,
      });
      return apiOk({ proposal: serializeProposal(document) }, { status: 201 });
    }

    // A client from another business must never be linked: the document would then show in that
    // client's library and wiki. Same lookup as the suite path (press-suite/create.ts).
    if (
      body.clientId &&
      !(await prisma.workspaceClient.findFirst({
        where: { id: body.clientId, workspaceId: workspace.id },
        select: { id: true },
      }))
    ) {
      return apiError("Client not found", 404);
    }

    const { user: workspaceOwner, template } = await ensureBaseRecords();

    // Resolve the document type for this new record. Defaults to PROPOSAL so existing callers
    // (the legacy "New document" flow that only knew about proposals) keep working unchanged.
    const documentType: DocumentType = (body.documentType as DocumentType) ?? "PROPOSAL";

    // Role-gate: developers can only create the lightweight types, never proposals/contracts.
    if (!allowedDocTypesForUser(actor).includes(documentType)) {
      return apiError("You don't have permission to create that document type.", 403);
    }

    // Pick the template: if the caller passed an explicit templateId, honour it; otherwise look
    // up the default template for this doc type (seeded by bootstrap), falling back to the
    // proposal template if the per-type seed is missing.
    // Another business never starts from Gitwork's stock row: its own template, or none (§270).
    const namedTemplate = body.templateId
      ? await prisma.documentTemplate.findFirst({
          where: { id: body.templateId, workspaceId: workspace.id },
        })
      : null;
    const selectedTemplate =
      namedTemplate ??
      (await starterTemplateFor(workspace.id, documentType, async () =>
        // Gitwork: the stock template for the type (or, for a named template that wasn't found,
        // none), falling back to the (always-present) proposal template. Keeps the API call
        // non-throwing even before bootstrap runs.
        (body.templateId
          ? null
          : await prisma.documentTemplate.findFirst({ where: { slug: TEMPLATE_SLUG_BY_TYPE[documentType] } })) ??
        template,
      ));

    // Build the section + child-row payloads. Priority order:
    //   1. If the picked template has a non-empty `sections` Json (e.g. workspace-owned templates
    //      edited via Settings → Templates), use those — that's the user's hand-curated content.
    //   2. Otherwise fall back to the hardcoded blueprint for this doc type. For PROPOSAL that
    //      means `getDefaultSectionPayload()`; for the contract types it's the blueprint module
    //      in `src/lib/templates/{type}.ts`.
    const templateSections =
      selectedTemplate?.sections && Array.isArray(selectedTemplate.sections)
        ? (selectedTemplate.sections as Array<{
            key: string;
            title: string;
            description?: string | null;
            sortOrder?: number;
            isVisible?: boolean;
            data: unknown;
          }>)
        : null;

    let sectionsCreate: Prisma.DocumentSectionCreateWithoutDocumentInput[];

    if (templateSections && templateSections.length > 0) {
      sectionsCreate = templateSections.map((section, index) => ({
        key: section.key,
        title: section.title,
        description: section.description ?? null,
        sortOrder: section.sortOrder ?? index,
        isVisible: section.isVisible ?? true,
        data: (section.data ?? {}) as Prisma.InputJsonValue,
      }));
    } else if (documentType === "PROPOSAL") {
      sectionsCreate = getDefaultSectionPayload();
    } else {
      const blueprints = getTemplateBlueprintsForType(documentType);
      sectionsCreate = blueprints.map((blueprint, index) => ({
        key: blueprint.key,
        title: blueprint.title,
        description: blueprint.description,
        sortOrder: index,
        isVisible: blueprint.visible ?? true,
        data: blueprint.data as unknown as Prisma.InputJsonValue,
      }));
    }

    // Propagate the client name through every section that references it (cover, parties,
    // signatures). Without this the operator would have to retype the same name 3-4 times per
    // clone. No-op when clientName is empty.
    sectionsCreate = applyClientNameToSections(sectionsCreate, body.clientName) as typeof sectionsCreate;

    // The blueprints are written as Gitwork, the supplier. Another business's document names that
    // business instead: its legal name, registration, address and email (§271). For Gitwork this
    // is a no-op, so its documents start exactly as before.
    const { identity, docTheme } = await loadWorkspaceBrand(workspace.id);
    sectionsCreate = rebrandValue(sectionsCreate, identity);

    // A file-backed type has NO sections, ever. Its content is a file on the Document
    // (`deckDoc` / `pressDoc` / `gridDoc`), and the template lookup above falls back to the
    // proposal blueprint whenever a type has no seeded template of its own — so a new spreadsheet
    // was being handed seven proposal sections it can never render. The library counted them, and
    // a Grid card read "7 BLOCKS" (§208).
    if ((FILE_BACKED_DOC_TYPES as readonly string[]).includes(documentType)) {
      sectionsCreate = [];
    }

    // Only proposals start with stocked timeline phases / cost line items / CTAs / links / assets.
    // For SLA/SOW the cover + section blueprints carry everything; we leave the child collections
    // empty so the editor doesn't show inherited proposal junk.
    const isProposal = documentType === "PROPOSAL";

    // Allocate a workspace-scoped, year-scoped, type-prefixed document number
    // (e.g. PROP-2026-014, SLA-2026-003, SOW-2026-007) and create the row with it. Retried with a
    // fresh number when another business already holds it (the column is unique table-wide; see
    // `createWithDocumentNumber`). The Press file prints the number, so it's built inside.
    const document = await createWithDocumentNumber(workspace.id, documentType, async (documentNumber) => {
      // PRESS starts from the Gitwork template rather than a blank page: cover, running header and
      // footer, our faces. It is built here and not in the editor because the branding has to live
      // INSIDE the .docx — drawn in the editor's chrome it would vanish the moment the file is sent
      // to a client. See `press-template.ts` (§201).
      const pressDoc =
        documentType === "PRESS"
          ? Buffer.from(
              await buildGitworkPressTemplate({
                title: body.title,
                clientName: body.clientName ?? undefined,
                documentNumber,
                // The business's own cover style when none was picked (§423). Gitwork has no theme.
                cover: pressCoverFor(body.pressCover, docTheme),
                identity,
                theme: docTheme,
              }),
            )
          : undefined;

      return prisma.document.create({
        data: {
          workspaceId: workspace.id,
          pressDoc,
          // Attribute to the caller, not the default workspace owner.
          ownerId: actor?.id ?? workspaceOwner.id,
          templateId: selectedTemplate?.id,
          documentType,
          documentNumber,
          status: "DRAFT",
          title: body.title,
          productName: body.productName,
          clientName: body.clientName,
          clientId: body.clientId ?? null,
          summary: "",
          version: "v1.0",
          metadata: {
            ...DEFAULT_PROPOSAL_METADATA,
            client: body.clientName ?? DEFAULT_PROPOSAL_METADATA.client,
            // "Prepared by" defaults to the logged-in creator. The template's own metadata is
            // deliberately never spread here, so a blueprint can't supply an owner that beats
            // the caller; only an identity-less API-key call falls back to the workspace owner.
            // Editable afterwards — the cover's "Prepared by" field writes straight to this.
            owner: resolveDocumentOwnerName(
              actor,
              templateOwnerName(selectedTemplate?.metadata),
              workspaceOwner.name,
            ),
            // DECK only: the starting deck's slug. Deck reads this on first open,
            // builds the slides and saves them to Document.deckDoc — so the choice
            // made here survives even though no slides exist yet.
            ...(documentType === "DECK" && body.deckTemplate
              ? { deckTemplate: body.deckTemplate }
              : {}),
          },
          sections: { create: sectionsCreate },
          costLineItems: isProposal ? { create: getDefaultCostsPayload() } : undefined,
          timelinePhases: isProposal ? { create: getDefaultTimelinePayload() } : undefined,
          links: isProposal ? { create: rebrandValue(getDefaultLinkPayload(), identity) } : undefined,
          ctas: isProposal ? { create: rebrandValue(getDefaultCtaPayload(), identity) } : undefined,
          assets: isProposal ? { create: getDefaultAssetPayload() } : undefined,
        },
        include: proposalInclude,
      });
    });

    return apiOk({ proposal: serializeProposal(document) }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
