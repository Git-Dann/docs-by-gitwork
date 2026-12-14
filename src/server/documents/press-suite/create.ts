/**
 * Create a business-suite document (§337): a PRESS document whose .docx is written from a suite
 * template, the business's identity and (when one is chosen) the client's record.
 *
 * Called from `POST /api/proposals` when the body carries `pressSuite`, after the route has checked
 * the caller may use the suite. The client is looked up inside the caller's workspace only: an id
 * from another workspace reads as "no client", never as someone else's details.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_PROPOSAL_METADATA } from "@/lib/default-template";
import { suiteTemplate } from "@/lib/press-suite";
import { loadWorkspaceIdentity } from "@/server/workspace-identity";
import { buildSuiteDocument, draftSuiteDocument } from "@/server/documents/press-suite/build";
import type { SuiteClient, SuiteContext } from "@/server/documents/press-suite/context";
import { allocateSuiteNumber } from "@/server/documents/press-suite/numbering";
import { proposalInclude } from "@/server/proposals";

const CLIENT_FIELDS = {
  id: true,
  name: true,
  legalCompanyName: true,
  companyNumber: true,
  vatNumber: true,
  billingAddressLine1: true,
  billingAddressLine2: true,
  billingCity: true,
  billingCounty: true,
  billingPostcode: true,
  billingCountry: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  postcode: true,
  country: true,
  primaryContactName: true,
  primaryContactEmail: true,
  invoiceEmail: true,
} as const satisfies Prisma.WorkspaceClientSelect;

export interface CreateSuiteInput {
  workspaceId: string;
  templateId: string;
  ownerId: string;
  author: { name: string; email: string };
  clientId?: string | null;
  /** Overrides the template's own title. */
  title?: string;
}

export async function createSuiteDocument(input: CreateSuiteInput) {
  const template = suiteTemplate(input.templateId);
  if (!template) throw new Error(`No business-suite template "${input.templateId}".`);

  const [identity, client] = await Promise.all([
    loadWorkspaceIdentity(input.workspaceId),
    input.clientId
      ? prisma.workspaceClient.findFirst({ where: { id: input.clientId, workspaceId: input.workspaceId }, select: CLIENT_FIELDS })
      : Promise.resolve(null),
  ]);
  const suiteClient: SuiteClient | null = client;

  // A clash on the globally unique document number (two people making an invoice in the same
  // second, or the same number in another workspace) moves on to the next number and tries again.
  for (let attempt = 0; ; attempt++) {
    const documentNumber = await allocateSuiteNumber(input.workspaceId, template, attempt);
    const ctx: SuiteContext = { identity, client: suiteClient, documentNumber, date: new Date(), author: input.author };
    const draft = draftSuiteDocument(template.id, ctx);
    const pressDoc = Buffer.from(await buildSuiteDocument(template.id, ctx, draft));
    try {
      return await prisma.document.create({
        data: {
          workspaceId: input.workspaceId,
          ownerId: input.ownerId,
          documentType: "PRESS",
          documentNumber,
          status: "DRAFT",
          title: input.title?.trim() || draft.title,
          productName: template.name,
          clientName: client?.name ?? null,
          clientId: client?.id ?? null,
          summary: template.description,
          version: "v1.0",
          pressDoc,
          metadata: {
            ...DEFAULT_PROPOSAL_METADATA,
            client: client?.name ?? DEFAULT_PROPOSAL_METADATA.client,
            owner: input.author.name,
            pressSuite: template.id,
          },
        },
        include: proposalInclude,
      });
    } catch (error) {
      const clash = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!clash || attempt >= 4) throw error;
    }
  }
}
