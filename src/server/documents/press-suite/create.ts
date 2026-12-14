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
import { FOLLOW_UP_SOURCE, PRICED_TEMPLATES, readSuiteMoney, type SuiteFollowUp, type SuiteMoney } from "@/lib/press-billing";
import { loadWorkspaceIdentity } from "@/server/workspace-identity";
import { loadBilling } from "@/server/workspace-billing";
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
  /** Priced lines for a quote or an invoice (§340). Ignored by every other template. */
  money?: SuiteMoney | null;
}

export async function createSuiteDocument(input: CreateSuiteInput) {
  const template = suiteTemplate(input.templateId);
  if (!template) throw new Error(`No business-suite template "${input.templateId}".`);

  const money = input.money && PRICED_TEMPLATES.has(template.id) ? input.money : undefined;
  const [identity, billing, client] = await Promise.all([
    loadWorkspaceIdentity(input.workspaceId),
    loadBilling(input.workspaceId),
    input.clientId
      ? prisma.workspaceClient.findFirst({ where: { id: input.clientId, workspaceId: input.workspaceId }, select: CLIENT_FIELDS })
      : Promise.resolve(null),
  ]);
  const suiteClient: SuiteClient | null = client;

  // A clash on the globally unique document number (two people making an invoice in the same
  // second, or the same number in another workspace) moves on to the next number and tries again.
  for (let attempt = 0; ; attempt++) {
    const documentNumber = await allocateSuiteNumber(input.workspaceId, template, attempt);
    const ctx: SuiteContext = { identity, client: suiteClient, documentNumber, date: new Date(), author: input.author, billing, money };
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
            ...(money ? { pressSuiteMoney: { ...money } } : {}),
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

/**
 * Raise an invoice from a quote, or the next invoice after one: the same client and the priced
 * lines the source was made with, a fresh number and today's date. An invoice from a quote names
 * the quote's number. The source is read inside the caller's workspace only.
 */
export async function createSuiteFollowUp(input: {
  workspaceId: string;
  sourceId: string;
  kind: SuiteFollowUp;
  ownerId: string;
  author: { name: string; email: string };
}) {
  const source = await prisma.document.findFirst({
    where: {
      id: input.sourceId,
      workspaceId: input.workspaceId,
      documentType: "PRESS",
      archivedAt: null,
    },
    select: { id: true, clientId: true, documentNumber: true, metadata: true },
  });
  const suite = (source?.metadata as { pressSuite?: unknown } | null)
    ?.pressSuite;
  if (!source || suite !== FOLLOW_UP_SOURCE[input.kind]) return null;
  const money = readSuiteMoney(source.metadata);
  return createSuiteDocument({
    workspaceId: input.workspaceId,
    templateId: "invoice",
    ownerId: input.ownerId,
    author: input.author,
    clientId: source.clientId,
    money:
      input.kind === "invoice-from-quote"
        ? {
            items: money?.items ?? [],
            vatRate:
              money?.vatRate ?? (await loadBilling(input.workspaceId)).vatRate,
            fromQuote: source.documentNumber ?? undefined,
          }
        : money
          ? { items: money.items, vatRate: money.vatRate }
          : null,
  });
}
