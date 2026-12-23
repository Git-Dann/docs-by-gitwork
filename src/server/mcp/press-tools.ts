/**
 * Press over MCP (§345): the business suite, invoices, reading and adding to a Word document, the
 * house-style check, covers, and sending for signature through DocuSeal.
 *
 * Every tool is a thin call onto the server function the Press editor and the suite gallery use,
 * and every gate is the app's own:
 * - A document is found through `reachable()` (client scope + document-type rule), exactly as the
 *   other document tools do, so an id outside the caller's reach reports "not found".
 * - The business suite (templates, follow-ups, invoices, mark paid) is Admins and Super Admins
 *   only (`canUseBusinessSuite`), as in the gallery and its routes.
 * - Writing a document needs 'Manage documents'; sending one for signature needs 'Share
 *   documents' (`docs.share`), as the Sign button does.
 */

import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { documentHref } from "@/lib/document-href";
import { FOLLOW_UP, FOLLOW_UP_LABEL, SUITE_FOLLOW_UPS, SuiteItemsSchema, invoicePayment, paymentState, readSuiteMoney, suiteTotals } from "@/lib/press-billing";
import { docxText, rolesInText, signatureMarkdown } from "@/lib/press-signature";
import { checkHouseStyle } from "@/lib/press-style-check";
import { PRICED_TEMPLATES } from "@/lib/press-billing";
import { SUITE_TEMPLATES, SUITE_TEMPLATE_IDS, suiteTemplate } from "@/lib/press-suite";
import { canShareDocs, canUseBusinessSuite, type EffectiveUser } from "@/server/auth/effective-user";
import { MAX_PRESS_BYTES, PressBodyRefused, appendPressBody } from "@/server/documents/press-body";
import { coverBrand, pressBodyOptionsFor } from "@/server/documents/press-theme";
import { CoverRefused, insertCover } from "@/server/documents/press-cover";
import {
  PRESS_SIGN_SELECT,
  PressSignRefused,
  pressSignRoles,
  pressSignatureInFlight,
  sendPressForSignature,
  suggestedSigner,
} from "@/server/documents/press-sign";
import { createSuiteDocument, createSuiteFollowUp, setInvoicePaid } from "@/server/documents/press-suite/create";
import { pressEditLock } from "@/server/documents/press-file";
import { canReachDocument } from "@/server/mcp/document-scope";
import { assertCanManage, reachable } from "@/server/mcp/document-tools";
import type { ToolDef } from "@/server/mcp/tool-kit";
import { PRESS_COVERS } from "@/types/proposal";

type Result = Awaited<ReturnType<ToolDef["handler"]>>;

export interface PressToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => Result;
}

/** Where a /sign link points. The MCP has no request to read a host from, so the app's own URL. */
const APP_ORIGIN = (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/$/, "");

function assertSuite(user: EffectiveUser, what: string) {
  if (!canUseBusinessSuite(user)) throw new Error(`Only Admins and Super Admins can ${what}: it is part of the business suite.`);
}

/** A reachable PRESS document and its saved file, or a refusal that says what to do. */
async function pressFile(user: EffectiveUser, documentId: string) {
  const doc = await reachable(user, documentId);
  if (doc.documentType !== "PRESS") throw new Error(`${doc.title} is a ${doc.documentType} document, not a Press (Word) document.`);
  const stored = await prisma.document.findUniqueOrThrow({ where: { id: documentId }, select: { pressDoc: true } });
  if (!stored.pressDoc) throw new Error(`${doc.title} has no Word file yet. Open it in Press once, then try again.`);
  return { doc, bytes: new Uint8Array(stored.pressDoc) };
}

/** The visible text of a .docx, one paragraph a line. */
export function pressPlainText(bytes: Uint8Array): string {
  const part = unzipSync(bytes)["word/document.xml"];
  if (!part) throw new Error("That file is not a Word document.");
  return docxText(strFromU8(part));
}

async function saveBytes(documentId: string, bytes: Uint8Array) {
  // Out for signature, or signed: the app refuses the same edit (§467).
  const locked = await pressEditLock(documentId);
  if (locked) throw new Error(locked);
  if (bytes.byteLength > MAX_PRESS_BYTES) {
    throw new Error(`That document comes to ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB, over the ${MAX_PRESS_BYTES / 1024 / 1024}MB limit.`);
  }
  await prisma.document.update({ where: { id: documentId }, data: { pressDoc: Buffer.from(bytes) }, select: { id: true } });
}

const idOnly = z.object({ documentId: z.string().min(1) });
const docIdSchema = { documentId: { type: "string", description: "The Press document's id." } };

export function buildPressTools({ resolveClient, textResult }: PressToolDeps): ToolDef[] {
  return [
    {
      name: "list_press_templates",
      description:
        "The business suite's Press templates (invoices, quotes, contracts, letters, delivery documents): id, " +
        "name, group, what each is for, whether it is about a client, and whether it takes priced lines. Pass an " +
        "id to create_press_from_template. Admins and Super Admins only.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async (user) => {
        assertSuite(user, "use the business suite");
        const rows = SUITE_TEMPLATES.map((t) => ({
          id: t.id,
          name: t.name,
          group: t.group,
          description: t.description,
          forClient: t.forClient,
          pricedLines: PRICED_TEMPLATES.has(t.id),
        }));
        return textResult(rows, `${rows.length} business-suite templates.`);
      },
    },
    {
      name: "create_press_from_template",
      description:
        "Create a Press document from a business-suite template, written from the workspace's identity and, when " +
        "given, the client's record. A quote or an invoice takes priced lines (`items`, pounds before VAT) and a " +
        "VAT rate; other templates ignore them. Numbered in the template's own series. Admins and Super Admins only.",
      inputSchema: {
        type: "object",
        properties: {
          templateId: { type: "string", enum: [...SUITE_TEMPLATE_IDS], description: "From list_press_templates." },
          client: { type: "string", description: "Client slug, id or name. Most templates are about a client." },
          title: { type: "string", description: "Overrides the template's own title." },
          items: {
            type: "array",
            maxItems: 40,
            items: {
              type: "object",
              properties: {
                description: { type: "string" },
                quantity: { type: "number" },
                unitPrice: { type: "number", description: "Pounds, before VAT." },
              },
              required: ["description", "quantity", "unitPrice"],
              additionalProperties: false,
            },
          },
          vatRate: { type: "number", description: "Percent, 0 to 100. Defaults to 20 when items are given." },
        },
        required: ["templateId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z
          .object({
            templateId: z.enum(SUITE_TEMPLATE_IDS),
            client: z.string().min(1).optional(),
            title: z.string().trim().min(1).max(200).optional(),
            items: SuiteItemsSchema.optional(),
            vatRate: z.number().min(0).max(100).optional(),
          })
          .strict()
          .parse(args);
        assertSuite(user, "use the business suite");
        assertCanManage(user, "create a document");
        const client = p.client ? await resolveClient(user, p.client) : null;
        const doc = await createSuiteDocument({
          workspaceId: user.workspaceId,
          templateId: p.templateId,
          ownerId: user.id,
          author: { name: user.name ?? user.email, email: user.email },
          clientId: client?.id ?? null,
          title: p.title,
          money: p.items?.length ? { items: p.items, vatRate: p.vatRate ?? 20 } : null,
        });
        const t = suiteTemplate(p.templateId)!;
        return textResult(
          { id: doc.id, title: doc.title, documentNumber: doc.documentNumber, editUrl: documentHref(doc) },
          `Created ${t.name} ${doc.documentNumber ?? ""}: "${doc.title}"${client ? ` for ${client.name}` : ""}.`,
        );
      },
    },
    {
      name: "create_press_follow_up",
      description:
        "Raise the next document from a business-suite one: " +
        SUITE_FOLLOW_UPS.map((k) => `\`${k}\` (${FOLLOW_UP_LABEL[k]}: ${FOLLOW_UP[k].hint})`).join("; ") +
        ". Admins and Super Admins only.",
      inputSchema: {
        type: "object",
        properties: {
          ...docIdSchema,
          kind: { type: "string", enum: [...SUITE_FOLLOW_UPS] },
          items: {
            type: "array",
            description:
              "credit-from-invoice only: the lines to credit, before VAT ({ description, quantity, unitPrice } in pounds). " +
              "Leave out to credit every line of the invoice. Money's Billing takes them off the invoice (§370).",
            items: {
              type: "object",
              properties: { description: { type: "string" }, quantity: { type: "number" }, unitPrice: { type: "number" } },
              required: ["description", "quantity", "unitPrice"],
            },
          },
        },
        required: ["documentId", "kind"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z
          .object({ documentId: z.string().min(1), kind: z.enum(SUITE_FOLLOW_UPS), items: SuiteItemsSchema.min(1).optional() })
          .strict()
          .parse(args);
        if (p.items && p.kind !== "credit-from-invoice") throw new Error("Only a credit note takes lines.");
        assertSuite(user, "use the business suite");
        assertCanManage(user, "create a document");
        const source = await reachable(user, p.documentId);
        const doc = await createSuiteFollowUp({
          workspaceId: source.workspaceId,
          sourceId: source.id,
          kind: p.kind,
          items: p.items,
          ownerId: user.id,
          author: { name: user.name ?? user.email, email: user.email },
        });
        if (!doc) throw new Error(`${source.title} can't have a ${FOLLOW_UP_LABEL[p.kind].toLowerCase()} raised from it: it needs to be a business-suite ${FOLLOW_UP[p.kind].from}.`);
        return textResult(
          { id: doc.id, title: doc.title, documentNumber: doc.documentNumber, editUrl: documentHref(doc) },
          `Created ${doc.documentNumber ?? ""} "${doc.title}" from ${source.title}.`,
        );
      },
    },
    {
      name: "list_invoices",
      description:
        "Business-suite invoices with their total, due date and payment state (paid, overdue, due, unknown), " +
        "newest first. Filter by client or state. Admins and Super Admins only.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, id or name." },
          state: { type: "string", enum: ["paid", "overdue", "due", "unknown", "unpaid"], description: "unpaid = overdue or due." },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z
          .object({ client: z.string().min(1).optional(), state: z.enum(["paid", "overdue", "due", "unknown", "unpaid"]).optional() })
          .strict()
          .parse(args);
        assertSuite(user, "see invoices");
        const client = p.client ? await resolveClient(user, p.client) : null;
        const rows = await prisma.document.findMany({
          where: { workspaceId: user.workspaceId, documentType: "PRESS", ...(client ? { clientId: client.id } : {}) },
          orderBy: { createdAt: "desc" },
          take: 1000,
          select: { id: true, title: true, documentNumber: true, clientName: true, clientId: true, ownerId: true, workspaceId: true, visibility: true, metadata: true, createdAt: true },
        });
        const out = [];
        for (const row of rows) {
          const payment = invoicePayment(row.metadata);
          if (!payment) continue;
          const state = paymentState(payment);
          if (p.state && (p.state === "unpaid" ? state !== "overdue" && state !== "due" : state !== p.state)) continue;
          if (!(await canReachDocument(user, row))) continue;
          out.push({ id: row.id, title: row.title, documentNumber: row.documentNumber, client: row.clientName, total: payment.total, dueAt: payment.dueAt, paidAt: payment.paidAt, state });
        }
        const owed = out.filter((r) => r.state === "overdue" || r.state === "due").reduce((s, r) => s + (r.total ?? 0), 0);
        return textResult(out, `${out.length} invoice${out.length === 1 ? "" : "s"}${out.length ? `; £${owed.toFixed(2)} unpaid among them` : ""}.`);
      },
    },
    {
      name: "set_invoice_paid",
      description: "Mark a business-suite invoice paid (today), or not paid. Admins and Super Admins only.",
      inputSchema: {
        type: "object",
        properties: { ...docIdSchema, paid: { type: "boolean" } },
        required: ["documentId", "paid"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), paid: z.boolean() }).strict().parse(args);
        assertSuite(user, "mark invoices paid");
        const doc = await reachable(user, p.documentId);
        const payment = await setInvoicePaid(doc.workspaceId, doc.id, p.paid);
        if (!payment) throw new Error(`${doc.title} isn't a business-suite invoice, so it can't be marked paid.`);
        return textResult(payment, `${doc.title} is marked ${p.paid ? "paid" : "not paid"}.`);
      },
    },
    {
      name: "read_press_text",
      description:
        "The text of a Press (Word) document, one paragraph a line, with its priced lines and totals when it is a " +
        "business-suite quote or invoice, and the signing roles it asks for. Read this before append_press_content " +
        "or set_press_content.",
      inputSchema: { type: "object", properties: docIdSchema, required: ["documentId"], additionalProperties: false },
      handler: async (user, args) => {
        const { documentId } = idOnly.parse(args);
        const { doc, bytes } = await pressFile(user, documentId);
        const text = pressPlainText(bytes);
        const meta = await prisma.document.findUnique({ where: { id: documentId }, select: { metadata: true } });
        const money = readSuiteMoney(meta?.metadata);
        return textResult(
          {
            title: doc.title,
            text,
            signingRoles: rolesInText(text),
            money: money && money.items.length ? { ...money, totals: suiteTotals(money.items, money.vatRate) } : null,
          },
          `${doc.title}: ${text.split(/\s+/).filter(Boolean).length} words.`,
        );
      },
    },
    {
      name: "check_press_style",
      description:
        "Check a Press document against the house style, as the editor's Check button does: em dashes, \"free\" " +
        "used as a sales word, placeholders left in, more than one house tagline, and American spellings. Returns " +
        "each finding with what to do about it.",
      inputSchema: { type: "object", properties: docIdSchema, required: ["documentId"], additionalProperties: false },
      handler: async (user, args) => {
        const { documentId } = idOnly.parse(args);
        const { doc, bytes } = await pressFile(user, documentId);
        const text = pressPlainText(bytes);
        const issues = checkHouseStyle(text).map((i) => ({
          kind: i.kind,
          found: i.found,
          advice: i.advice,
          context: text.slice(Math.max(0, i.index - 40), i.index + i.length + 40).replace(/\n/g, " "),
        }));
        return textResult(issues, issues.length ? `${issues.length} thing${issues.length === 1 ? "" : "s"} to look at in ${doc.title}.` : `${doc.title} follows the house style.`);
      },
    },
    {
      name: "append_press_content",
      description:
        "Add markdown to the END of a Press document, keeping everything already in it, a .docx someone opened " +
        "included. Same markdown as set_press_content: headings, paragraphs, bullets, numbered lines, tables, `>` " +
        "callouts, links and bold/italic/code. Needs 'Manage documents'.",
      inputSchema: {
        type: "object",
        properties: { ...docIdSchema, markdown: { type: "string", description: "What to add." } },
        required: ["documentId", "markdown"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), markdown: z.string().min(1).max(400_000) }).strict().parse(args);
        assertCanManage(user, "write a document's contents");
        const { doc, bytes } = await pressFile(user, p.documentId);
        let next: Uint8Array;
        try {
          next = appendPressBody(bytes, p.markdown, await pressBodyOptionsFor(user.workspaceId));
        } catch (refusal) {
          if (refusal instanceof PressBodyRefused) throw new Error(refusal.message);
          throw refusal;
        }
        await saveBytes(doc.id, next);
        const words = p.markdown.split(/\s+/).filter(Boolean).length;
        return textResult({ id: doc.id, words, bytes: next.byteLength }, `Added ${words} word${words === 1 ? "" : "s"} to the end of ${doc.title}.`);
      },
    },
    {
      name: "add_press_signature",
      description:
        "Add a signature block to the end of a Press document, as Insert → Signature does: DocuSeal fields for " +
        "the client, for us, or both. Then send_press_for_signature sends it. Needs 'Manage documents'.",
      inputSchema: {
        type: "object",
        properties: { ...docIdSchema, parties: { type: "string", enum: ["both", "client", "company"], description: "Defaults to both." } },
        required: ["documentId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), parties: z.enum(["both", "client", "company"]).default("both") }).strict().parse(args);
        assertCanManage(user, "add a signature to a document");
        const { doc, bytes } = await pressFile(user, p.documentId);
        const next = appendPressBody(bytes, signatureMarkdown(p.parties), await pressBodyOptionsFor(user.workspaceId));
        await saveBytes(doc.id, next);
        return textResult({ id: doc.id, roles: rolesInText(pressPlainText(next)) }, `Added a signature block to ${doc.title}.`);
      },
    },
    {
      name: "set_press_cover",
      description:
        "Put a front cover on a Press document, or swap the one it has: light, dark or simple, filled from the " +
        "title, client and document number. Needs 'Manage documents'.",
      inputSchema: {
        type: "object",
        properties: { ...docIdSchema, cover: { type: "string", enum: [...PRESS_COVERS], description: "Defaults to dark." } },
        required: ["documentId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), cover: z.enum(PRESS_COVERS).default("dark") }).strict().parse(args);
        assertCanManage(user, "edit a document");
        const { doc, bytes } = await pressFile(user, p.documentId);
        const row = await prisma.document.findUniqueOrThrow({ where: { id: doc.id }, select: { clientName: true, documentNumber: true } });
        let covered: ArrayBuffer;
        try {
          covered = insertCover(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
            title: doc.title,
            cover: p.cover,
            clientName: row.clientName ?? undefined,
            documentNumber: row.documentNumber ?? undefined,
            ...(await coverBrand(doc.workspaceId)),
          });
        } catch (refusal) {
          if (refusal instanceof CoverRefused) throw new Error(refusal.message);
          throw refusal;
        }
        await saveBytes(doc.id, new Uint8Array(covered));
        return textResult({ id: doc.id, cover: p.cover }, `${doc.title} has the ${p.cover} cover.`);
      },
    },
    {
      name: "replace_press_file",
      description:
        "Replace a Press document's Word file with a .docx you give, base64-encoded, as File → Open does. To open " +
        "a .docx as a new document: create_document, then this. Up to 25MB. Needs " +
        "'Manage documents'.",
      inputSchema: {
        type: "object",
        properties: { ...docIdSchema, docxBase64: { type: "string", description: "The .docx file, base64." } },
        required: ["documentId", "docxBase64"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), docxBase64: z.string().min(8).max(36_000_000) }).strict().parse(args);
        assertCanManage(user, "replace a document's file");
        const doc = await reachable(user, p.documentId);
        if (doc.documentType !== "PRESS") throw new Error(`${doc.title} is a ${doc.documentType} document, not a Press (Word) document.`);
        const bytes = new Uint8Array(Buffer.from(p.docxBase64, "base64"));
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("That isn't a Word (.docx) document.");
        try {
          pressPlainText(bytes);
        } catch {
          throw new Error("That file couldn't be read as a Word (.docx) document.");
        }
        await saveBytes(doc.id, bytes);
        return textResult({ id: doc.id, bytes: bytes.byteLength }, `${doc.title} now holds the file you sent.`);
      },
    },
    {
      name: "get_press_signing",
      description:
        "Who a Press document asks to sign (the roles its signature fields name), a suggested signer for each, and " +
        "the request out for signature now with each signer's status and /sign link. Needs 'Share documents'.",
      inputSchema: { type: "object", properties: docIdSchema, required: ["documentId"], additionalProperties: false },
      handler: async (user, args) => {
        const { documentId } = idOnly.parse(args);
        if (!canShareDocs(user)) throw new Error("You can't send documents for signature: it needs the 'Share documents' permission.");
        const doc = await signDoc(user, documentId);
        const roles = pressSignRoles(doc);
        const request = await pressSignatureInFlight(doc.id, APP_ORIGIN);
        return textResult(
          { roles: roles.map((role) => ({ role, ...suggestedSigner(doc, user, role) })), request },
          roles.length
            ? `${doc.title} asks ${roles.join(" and ")} to sign${request ? `; a request is ${request.status.toLowerCase()}` : ""}.`
            : `${doc.title} has no signature fields yet: add_press_signature adds them.`,
        );
      },
    },
    {
      name: "send_press_for_signature",
      description:
        "Send a Press document for signature through DocuSeal: one signer (name and email) per role its signature " +
        "fields name, usually Client and Company (get_press_signing lists them). Sending again withdraws the request " +
        "out now; a signed document is never resent. Needs 'Share documents'.",
      inputSchema: {
        type: "object",
        properties: {
          ...docIdSchema,
          signers: {
            type: "array",
            minItems: 1,
            maxItems: 10,
            items: {
              type: "object",
              properties: { role: { type: "string" }, name: { type: "string" }, email: { type: "string" } },
              required: ["role", "name", "email"],
              additionalProperties: false,
            },
          },
        },
        required: ["documentId", "signers"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z
          .object({
            documentId: z.string().min(1),
            signers: z
              .array(z.object({ role: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(320) }).strict())
              .min(1)
              .max(10),
          })
          .strict()
          .parse(args);
        if (!canShareDocs(user)) throw new Error("You can't send documents for signature: it needs the 'Share documents' permission.");
        const doc = await signDoc(user, p.documentId);
        const request = await sendPressForSignature({ doc, senderId: user.id, signers: p.signers, origin: APP_ORIGIN });
        return textResult(request, `${doc.title} is out for signature with ${request?.signers.map((s) => s.name).join(" and ")}.`);
      },
    },
  ];
}

/** The document as press-sign reads it, after the same reach check as every other document tool. */
async function signDoc(user: EffectiveUser, documentId: string) {
  await reachable(user, documentId);
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: documentId }, select: PRESS_SIGN_SELECT });
  try {
    pressSignRoles(doc);
  } catch (refusal) {
    if (refusal instanceof PressSignRefused) throw new Error(refusal.message);
    throw refusal;
  }
  return doc;
}
