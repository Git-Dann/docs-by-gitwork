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
import {
  CREDIT_NOTE_TEMPLATE,
  FOLLOW_UP,
  INVOICE_TEMPLATES,
  PRICED_TEMPLATES,
  invoicePayment,
  readSuiteMoney,
  type SuiteFollowUp,
  type SuiteItem,
  type SuiteMoney,
} from "@/lib/press-billing";
import { loadWorkspaceBrand } from "@/server/workspace-identity";
import { loadBilling } from "@/server/workspace-billing";
import { buildSuiteDocument, draftSuiteDocument } from "@/server/documents/press-suite/build";
import { addDays, type SuiteClient, type SuiteContext, type SuiteInvoiceRef } from "@/server/documents/press-suite/context";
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
  /**
   * Priced lines for a quote or an invoice (§340), or the lines a credit note raised against an
   * invoice credits (§370). Ignored by every other template.
   */
  money?: SuiteMoney | null;
  /** The invoice a reminder, receipt or credit note is raised against (§342). */
  against?: SuiteInvoiceRef | null;
  /** The document this one was raised from, kept on metadata for the trail. */
  fromDocumentId?: string;
}

export async function createSuiteDocument(input: CreateSuiteInput) {
  const template = suiteTemplate(input.templateId);
  if (!template) throw new Error(`No business-suite template "${input.templateId}".`);

  const takesMoney = PRICED_TEMPLATES.has(template.id) || (template.id === CREDIT_NOTE_TEMPLATE && Boolean(input.against));
  const money = input.money && takesMoney ? input.money : undefined;
  const [{ identity, docTheme }, billing, client] = await Promise.all([
    loadWorkspaceBrand(input.workspaceId),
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
    const date = new Date();
    const ctx: SuiteContext = {
      identity,
      theme: docTheme,
      client: suiteClient,
      documentNumber,
      date,
      author: input.author,
      billing,
      money,
      against: input.against ?? undefined,
    };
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
            // When an invoice falls due, fixed at the terms in force when it was written (§342).
            ...(INVOICE_TEMPLATES.has(template.id) ? { pressSuiteDueAt: addDays(date, billing.paymentDays).toISOString() } : {}),
            ...(input.fromDocumentId ? { pressSuiteFrom: input.fromDocumentId } : {}),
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
 * A follow-up (§340, §342): a new suite document raised from a quote or an invoice, for the same
 * client, with a fresh number and today's date.
 *
 *  · invoice from a quote, or the next invoice: the source's priced lines; from a quote, the quote's
 *    number is named in the invoice.
 *  · payment reminder, receipt, credit note: written against the invoice, with its number, date,
 *    due date and lines. A receipt also marks the invoice paid, since it says it was.
 *  · a credit note credits `items` when they're given (the lines chosen in Press), else every line
 *    of the invoice, and keeps them on its metadata so Money's Billing can take them off (§370).
 *
 * The source is read inside the caller's workspace only. Lines are the ones the source was created
 * with, not later edits in Press.
 */
export async function createSuiteFollowUp(input: {
  workspaceId: string;
  sourceId: string;
  kind: SuiteFollowUp;
  ownerId: string;
  author: { name: string; email: string };
  /** Credit note only: the lines to credit, before VAT. Defaults to every line of the invoice. */
  items?: SuiteItem[];
}) {
  const source = await prisma.document.findFirst({
    where: { id: input.sourceId, workspaceId: input.workspaceId, documentType: "PRESS", archivedAt: null },
    select: { id: true, clientId: true, documentNumber: true, metadata: true, createdAt: true },
  });
  const plan = FOLLOW_UP[input.kind];
  const suite = (source?.metadata as { pressSuite?: unknown } | null)?.pressSuite;
  if (!source || suite !== plan.from) return null;
  const money = readSuiteMoney(source.metadata);
  const common = {
    workspaceId: input.workspaceId,
    ownerId: input.ownerId,
    author: input.author,
    clientId: source.clientId,
    fromDocumentId: source.id,
  };

  if (input.kind === "invoice-from-quote" || input.kind === "next-invoice") {
    return createSuiteDocument({
      ...common,
      templateId: plan.to,
      money:
        input.kind === "invoice-from-quote"
          ? {
              items: money?.items ?? [],
              vatRate: money?.vatRate ?? (await loadBilling(input.workspaceId)).vatRate,
              fromQuote: source.documentNumber ?? undefined,
            }
          : money
            ? { items: money.items, vatRate: money.vatRate }
            : null,
    });
  }

  const payment = invoicePayment(source.metadata);
  const credit = input.kind === "credit-from-invoice";
  const against: SuiteInvoiceRef = {
    number: source.documentNumber ?? "",
    date: source.createdAt,
    dueAt: payment?.dueAt ? new Date(payment.dueAt) : null,
    items: credit && input.items?.length ? input.items : (money?.items ?? []),
    vatRate: money?.vatRate ?? (await loadBilling(input.workspaceId)).vatRate,
  };
  const created = await createSuiteDocument({
    ...common,
    templateId: plan.to,
    against,
    // The lines it credits, so Billing can take them off the invoice (§370). None when the invoice
    // had no priced lines and none were chosen: that credit note is counted as uncounted.
    money: credit && against.items.length ? { items: against.items, vatRate: against.vatRate } : null,
  });
  if (input.kind === "receipt-from-invoice" && !payment?.paidAt) {
    await setInvoicePaid(input.workspaceId, source.id, true);
  }
  return created;
}

/**
 * Mark a suite invoice paid, or not paid (§342). Stamped on its metadata, so it needs no column and
 * travels with the document. Returns the new payment facts, or null if it isn't a suite invoice in
 * this workspace.
 */
export async function setInvoicePaid(workspaceId: string, documentId: string, paid: boolean) {
  const doc = await prisma.document.findFirst({
    where: { id: documentId, workspaceId, documentType: "PRESS" },
    select: { id: true, metadata: true },
  });
  if (!doc || !invoicePayment(doc.metadata)) return null;
  const metadata = { ...(doc.metadata as Record<string, unknown>) };
  // Marking an already-paid invoice paid again (a second receipt, a repeated MCP call) keeps the
  // date it was first paid: that date is what Money and the receipt report.
  if (paid) {
    if (typeof metadata.pressSuitePaidAt !== "string" || !metadata.pressSuitePaidAt) {
      metadata.pressSuitePaidAt = new Date().toISOString();
    }
  } else delete metadata.pressSuitePaidAt;
  await prisma.document.update({ where: { id: doc.id }, data: { metadata: metadata as Prisma.InputJsonValue } });
  return invoicePayment(metadata);
}
