/**
 * Reading, sharing, exporting and signing a document — over MCP.
 *
 * Before this, the MCP could create a document, list documents and edit one. Everything a
 * document is actually FOR — sending it to a client, getting it signed, pulling the PDF back —
 * existed only behind the browser UI, so an agent could write a proposal and then had no way to
 * do anything with it (§211). Deleting one was the same gap in the other direction: an agent
 * could create a document but never undo it (§212).
 *
 * Every tool here is a thin call onto the same server function the UI uses — `set_grid_content`
 * included, which composes a workbook with the editor's own `workbookFromSheets` and writes it
 * under the editor's own size ceiling (§238). None reimplements a rule, and in particular none reimplements the scope rule: `canReachDocument` decides what the
 * caller may touch, exactly as `update_document` does, and a document outside it reports as "not
 * found" rather than "forbidden", so an id outside the caller's clients reveals nothing.
 */

import { z } from "zod";
import {
  MAX_GRID_BYTES,
  workbookFromSheets,
  type GridValue,
} from "@/lib/grid-workbook";
import { prisma } from "@/lib/prisma";
import { isFileBacked } from "@/lib/document-href";
import { MAX_PRESS_BYTES, PressBodyRefused, setPressBody } from "@/server/documents/press-body";
import { allowedDocTypesForUser, canManageDocs, type EffectiveUser } from "@/server/auth/effective-user";
import { getDocumentAnalytics } from "@/server/document-analytics";
import { disableDocumentShare, enableDocumentShare } from "@/server/documents";
import { DocumentDeleteRefused, deleteDocument } from "@/server/documents/delete";
import { canReachDocument } from "@/server/mcp/document-scope";
import { textResult, type ToolDef } from "@/server/mcp/tool-kit";
import { proposalInclude, serializeProposal } from "@/server/proposals";

/**
 * Find a document the caller may act on, or refuse.
 *
 * Two gates, and both matter. `canReachDocument` is the CLIENT rule — is this document for a
 * client they work on, or their own client-less draft. `allowedDocTypesForUser` is the TYPE rule —
 * a developer may not see proposals and contracts at all. `list_documents` applies both; a tool
 * that applied only the first would hand a developer a contract by id.
 */
async function reachable(user: EffectiveUser, documentId: string) {
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    select: { id: true, workspaceId: true, clientId: true, ownerId: true, documentType: true, title: true },
  });
  if (!doc || !(await canReachDocument(user, doc))) throw new Error("Document not found.");
  if (!allowedDocTypesForUser(user).includes(doc.documentType)) throw new Error("Document not found.");
  return doc;
}

/** Writes need the Docs permission on top of reach — reading one does not imply changing it. */
function assertCanManage(user: EffectiveUser, what: string) {
  if (!canManageDocs(user)) {
    throw new Error(`You do not have the 'Manage documents' permission, which is needed to ${what}.`);
  }
}

const idOnly = z.object({ documentId: z.string().min(1) });

export const DOCUMENT_TOOLS: ToolDef[] = [
  {
    name: "get_document",
    description:
      "Read ONE document in full — its sections and their content, status, client, document " +
      "number, and whether it is shared, signed or exported. `list_documents` gives you the ids. " +
      "Use this before update_document so you edit from what is actually there.",
    inputSchema: {
      type: "object",
      properties: { documentId: { type: "string", description: "The document's cuid." } },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const { documentId } = idOnly.parse(args);
      await reachable(user, documentId);
      const doc = await prisma.document.findUniqueOrThrow({
        where: { id: documentId },
        include: proposalInclude,
      });
      const serialized = serializeProposal(doc);
      return textResult(
        serialized,
        `${doc.title} — ${doc.documentType}, ${doc.status}${doc.isShared ? ", shared" : ""}.`,
      );
    },
  },
  {
    name: "share_document",
    description:
      "Turn a document's public share link on or off. Sharing mints a tokenised URL " +
      "(`/docs/<token>`) the client opens without signing in — the token alone grants access, so " +
      "treat the URL as a secret and never post it anywhere public. Turning sharing off revokes " +
      "it immediately; turning it back on issues the SAME token, so an old link starts working " +
      "again. Needs the 'Manage documents' permission.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string" },
        shared: { type: "boolean", description: "true to share, false to revoke. Default true." },
      },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = z.object({ documentId: z.string().min(1), shared: z.boolean().optional() }).parse(args);
      const doc = await reachable(user, parsed.documentId);
      assertCanManage(user, "share a document");

      if (parsed.shared === false) {
        await disableDocumentShare(parsed.documentId);
        return textResult({ isShared: false }, `Sharing is off for ${doc.title}. The old link no longer opens.`);
      }
      const { shareToken, url } = await enableDocumentShare(parsed.documentId);
      return textResult(
        { isShared: true, shareToken, url },
        `${doc.title} is shared. The link is a credential — send it to the client directly.`,
      );
    },
  },
  {
    name: "export_document",
    description:
      "Export a document and return where to get it. PDF renders the document's shared client " +
      "view with headless Chromium and returns the URL to download it from — the document has to " +
      "be SHARED first (use share_document), because that shared view is what gets rendered. " +
      "PRINT returns the printable in-app view. SHARE_LINK is not a file — it mints the tokenised " +
      "client link, the same as share_document. There is no DOCX or XLSX export: a Press document " +
      "already IS a .docx and a Grid IS a spreadsheet, so download those from their editors. " +
      "Every URL returned needs your Foundry session (or, for a share link, the token itself).",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string" },
        format: { type: "string", enum: ["PDF", "PRINT", "SHARE_LINK"], description: "Default PDF." },
      },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = z
        .object({
          documentId: z.string().min(1),
          format: z.enum(["PDF", "PRINT", "SHARE_LINK"]).optional(),
        })
        .parse(args);
      const doc = await reachable(user, parsed.documentId);
      assertCanManage(user, "export a document");
      const format = parsed.format ?? "PDF";

      // SHARE_LINK is not really an export — it is the share toggle wearing an export's name, and
      // the UI route treats it that way too. Route it to the real thing rather than recording a
      // file that never exists.
      if (format === "SHARE_LINK") {
        const { shareToken, url } = await enableDocumentShare(parsed.documentId);
        return textResult({ format, shareToken, url }, `${doc.title} is shared at a tokenised link.`);
      }

      // PDF used to record a PENDING row and say it would "complete shortly after". Nothing ever
      // completed it: no job reads `Export`, and the real PDF is rendered on demand by
      // `/api/proposals/[id]/pdf`. So the tool reported progress that would never happen (§238).
      // It now either names the URL that produces the file, or says why it cannot.
      if (format === "PDF") {
        if (isFileBacked(doc.documentType)) {
          throw new Error(
            `${doc.title} is a ${doc.documentType} document — its content is already a file, and the PDF renderer only knows how to draw a sectioned document. Download it from its own editor instead.`,
          );
        }
        const shared = await prisma.document.findUniqueOrThrow({
          where: { id: parsed.documentId },
          select: { isShared: true, shareToken: true },
        });
        // The renderer points Chromium at the PUBLIC `/docs/<token>` view, because /app needs a
        // session Chromium cannot carry. No share, no page to render — and minting one is a
        // decision about handing out a credential, so it is asked for rather than assumed.
        if (!shared.isShared || !shared.shareToken) {
          throw new Error(
            `${doc.title} has not been shared, and the PDF is rendered from its shared client view. Call share_document first — the link it mints is a credential, so only do that if the document is ready to leave the building.`,
          );
        }
        const url = `/api/proposals/${parsed.documentId}/pdf`;
        const record = await prisma.export.create({
          data: { documentId: parsed.documentId, format, status: "READY", url, completedAt: new Date() },
          select: { id: true, format: true, status: true, url: true, requestedAt: true, completedAt: true },
        });
        return textResult(
          record,
          `PDF of ${doc.title} is ready at ${url} — open it signed in to Foundry, and it downloads the rendered document.`,
        );
      }

      const url = `/app/docs/${parsed.documentId}/print`;
      const record = await prisma.export.create({
        data: { documentId: parsed.documentId, format, status: "READY", url, completedAt: new Date() },
        select: { id: true, format: true, status: true, url: true, requestedAt: true, completedAt: true },
      });
      return textResult(record, `${doc.title} is ready to print at ${url}.`);
    },
  },
  {
    name: "set_press_content",
    description:
      "Write the body of a PRESS (Word) document from markdown. The Gitwork cover, the running " +
      "header and footer, the page size and the embedded fonts are kept exactly as they are — " +
      "only the text after the cover is replaced, so send the WHOLE body each time, not an " +
      "addition. Supported: `#`/`##`/`###` headings, paragraphs, `-` bullets, `1.` numbered " +
      "lines, and `**bold**` / `*italic*` / `code` within a line. NOT supported: tables, images " +
      "and links — those need Word parts this does not write, so write them in Press itself. " +
      "Only works on a PRESS document made from the Gitwork template. Needs the 'Manage " +
      "documents' permission.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string", description: "The PRESS document's cuid." },
        markdown: {
          type: "string",
          description: "The whole body, in the markdown subset above. Replaces what is there.",
        },
      },
      required: ["documentId", "markdown"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = z
        .object({ documentId: z.string().min(1), markdown: z.string().max(400_000) })
        .parse(args);
      const doc = await reachable(user, parsed.documentId);
      assertCanManage(user, "write a document's contents");
      if (doc.documentType !== "PRESS") {
        throw new Error(
          `${doc.title} is a ${doc.documentType} document. set_press_content only writes a PRESS (Word) document; use update_document for a proposal's sections.`,
        );
      }

      const stored = await prisma.document.findUniqueOrThrow({
        where: { id: parsed.documentId },
        select: { pressDoc: true },
      });
      if (!stored.pressDoc) {
        throw new Error(`${doc.title} has no Word file yet. Open it in Press once, then try again.`);
      }

      let bytes: Uint8Array;
      try {
        bytes = setPressBody(new Uint8Array(stored.pressDoc), parsed.markdown);
      } catch (refusal) {
        if (refusal instanceof PressBodyRefused) throw new Error(refusal.message);
        throw refusal;
      }
      // The same ceiling the file route saves under, for the same reason: a document an agent
      // writes has to be one the editor can then save back.
      if (bytes.byteLength > MAX_PRESS_BYTES) {
        throw new Error(
          `That document comes to ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB — over the ${MAX_PRESS_BYTES / 1024 / 1024}MB limit.`,
        );
      }

      await prisma.document.update({
        where: { id: parsed.documentId },
        data: { pressDoc: Buffer.from(bytes) },
      });
      const words = parsed.markdown.split(/\s+/).filter(Boolean).length;
      return textResult(
        { id: parsed.documentId, words, bytes: bytes.byteLength },
        `Wrote ${words} word${words === 1 ? "" : "s"} into ${doc.title}. Its cover, header and footer are untouched.`,
      );
    },
  },
  {
    name: "set_grid_content",
    description:
      "Write the contents of a GRID (spreadsheet) document — rows of values, one list per sheet. " +
      "This REPLACES the whole workbook, so send every sheet you want to keep, not just the " +
      "changed one; read it back with get_document first if you are editing rather than filling " +
      "a new one. A value starting with `=` is a formula (`=SUM(A1:A10)`); to write that as " +
      "literal text, prefix it with an apostrophe (`'=not a formula`). An empty string or null " +
      "leaves the cell empty. Rows are a plain grid — the first row is row 1, and nothing here " +
      "sets fonts, colours or column widths. Only works on a GRID; use update_document for a " +
      "proposal's sections. Needs the 'Manage documents' permission.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string", description: "The GRID document's cuid." },
        sheets: {
          type: "array",
          description: "One entry per sheet, in tab order. At least one.",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Tab name. Defaults to Sheet1, Sheet2, …" },
              rows: {
                type: "array",
                description: "Rows of cell values, top to bottom. Ragged rows are fine.",
                items: { type: "array", items: {} },
              },
            },
            required: ["rows"],
            additionalProperties: false,
          },
        },
      },
      required: ["documentId", "sheets"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const gridValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
      const parsed = z
        .object({
          documentId: z.string().min(1),
          sheets: z
            .array(
              z.object({
                name: z.string().max(31).optional(),
                rows: z.array(z.array(gridValue)),
              }),
            )
            .min(1),
        })
        .parse(args);
      const doc = await reachable(user, parsed.documentId);
      assertCanManage(user, "write a spreadsheet's contents");
      if (doc.documentType !== "GRID") {
        throw new Error(
          `${doc.title} is a ${doc.documentType} document, not a spreadsheet. set_grid_content only writes a GRID.`,
        );
      }

      const workbook = workbookFromSheets(
        parsed.sheets as Array<{ name?: string; rows: GridValue[][] }>,
        doc.title,
      );
      // The same ceiling the editor saves under, checked BEFORE the write rather than after: a
      // workbook too big to save from the UI should never get into the column in the first place.
      const size = JSON.stringify(workbook).length;
      if (size > MAX_GRID_BYTES) {
        throw new Error(
          `That workbook is ${(size / 1024 / 1024).toFixed(1)}MB of data — over the ${MAX_GRID_BYTES / 1024 / 1024}MB limit. Send fewer rows.`,
        );
      }

      await prisma.document.update({
        where: { id: parsed.documentId },
        data: { gridDoc: workbook as unknown as object },
      });
      const cells = parsed.sheets.reduce(
        (total, sheet) =>
          total + sheet.rows.reduce((n, row) => n + row.filter((v) => v !== null && v !== "").length, 0),
        0,
      );
      return textResult(
        { id: parsed.documentId, sheets: workbook.sheetOrder.length, cells },
        `Wrote ${cells} cell${cells === 1 ? "" : "s"} across ${workbook.sheetOrder.length} sheet${workbook.sheetOrder.length === 1 ? "" : "s"} into ${doc.title}.`,
      );
    },
  },
  {
    name: "list_signature_requests",
    description:
      "Who has been asked to sign a document, and who has. Returns each signature request with " +
      "its signers, their status and when they signed. Read-only — sending a document for " +
      "signature is still done in the Docs UI.",
    inputSchema: {
      type: "object",
      properties: { documentId: { type: "string" } },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const { documentId } = idOnly.parse(args);
      const doc = await reachable(user, documentId);
      const requests = await prisma.signatureRequest.findMany({
        where: { documentId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          status: true,
          createdAt: true,
          completedAt: true,
          signers: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              status: true,
              signedAt: true,
              signingOrder: true,
            },
            // `signingOrder` is the order they are asked to sign in; nulls last so an
            // unordered signer does not jump the queue in the read-out.
            orderBy: [{ signingOrder: "asc" }, { name: "asc" }],
          },
        },
      });
      const outstanding = requests
        .flatMap((request) => request.signers)
        .filter((signer) => signer.status !== "SIGNED").length;
      return textResult(
        requests,
        requests.length === 0
          ? `${doc.title} has never been sent for signature.`
          : `${requests.length} signature request${requests.length === 1 ? "" : "s"} on ${doc.title}; ${outstanding} signer${outstanding === 1 ? "" : "s"} outstanding.`,
      );
    },
  },
  {
    name: "get_document_analytics",
    description:
      "How a shared document has actually been read: views, unique visitors, total time, and " +
      "which sections held attention. Only meaningful once the document has been shared and " +
      "opened — an unshared one has nothing to report.",
    inputSchema: {
      type: "object",
      properties: { documentId: { type: "string" } },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const { documentId } = idOnly.parse(args);
      const doc = await reachable(user, documentId);
      const analytics = await getDocumentAnalytics(documentId);
      if (!analytics) return textResult({}, `No views recorded for ${doc.title} yet.`);
      return textResult(analytics, `Read activity for ${doc.title}.`);
    },
  },
  {
    name: "delete_document",
    description:
      "Permanently delete a document, with its sections, costs, versions and view history. This " +
      "cannot be undone — prefer archiving (update_document with status ARCHIVED) unless the " +
      "document is genuinely unwanted. A document that has been signed and executed is refused.",
    inputSchema: {
      type: "object",
      properties: { documentId: { type: "string" } },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const { documentId } = idOnly.parse(args);
      const doc = await reachable(user, documentId);
      assertCanManage(user, "delete a document");
      try {
        await deleteDocument(user, documentId, doc.workspaceId);
      } catch (refusal) {
        if (refusal instanceof DocumentDeleteRefused) {
          throw new Error(`${refusal.message} ${refusal.remedy}`);
        }
        throw refusal;
      }
      return textResult({ id: documentId, deleted: true }, `Deleted ${doc.title}.`);
    },
  },
];
