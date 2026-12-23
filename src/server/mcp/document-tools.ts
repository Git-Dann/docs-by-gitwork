/**
 * Reading, sharing, exporting and signing a document — over MCP.
 *
 * Before this, the MCP could create a document, list documents and edit one. Everything a
 * document is actually FOR — sending it to a client, getting it signed, pulling the PDF back —
 * existed only behind the browser UI, so an agent could write a proposal and then had no way to
 * do anything with it (§211). Deleting one was the same gap in the other direction: an agent
 * could create a document but never undo it (§212).
 *
 * Every tool here is a thin call onto the same server function the UI uses. None reimplements a
 * rule, and in particular none reimplements the scope rule: `canReachDocument` decides what the
 * caller may touch, exactly as `update_document` does, and a document outside it reports as "not
 * found" rather than "forbidden", so an id outside the caller's clients reveals nothing.
 */

import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { documentHref, isFileBacked } from "@/lib/document-href";
import { docxText } from "@/lib/press-signature";
import { MAX_PRESS_BYTES, PressBodyRefused, setPressBody } from "@/server/documents/press-body";
import { pressBodyOptionsFor } from "@/server/documents/press-theme";
import { pressEditLock } from "@/server/documents/press-file";
import {
  allowedDocTypesForUser,
  assertCan,
  canManageDocs,
  canShareDocs,
  canUseBusinessSuite,
  canViewCosts,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { getDocumentAnalytics, withoutPageDetail } from "@/server/document-analytics";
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
export async function reachable(user: EffectiveUser, documentId: string) {
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    select: { id: true, workspaceId: true, clientId: true, ownerId: true, visibility: true, documentType: true, title: true },
  });
  if (!doc || !(await canReachDocument(user, doc))) throw new Error("Document not found.");
  if (!allowedDocTypesForUser(user).includes(doc.documentType)) throw new Error("Document not found.");
  return doc;
}

/** Writes need the Docs permission on top of reach — reading one does not imply changing it. */
export function assertCanManage(user: EffectiveUser, what: string) {
  if (!canManageDocs(user)) {
    throw new Error(`You do not have the 'Manage documents' permission, which is needed to ${what}.`);
  }
}

const idOnly = z.object({ documentId: z.string().min(1) });

/** A Word file's visible text, one paragraph a line (as read_press_text gives it). */
function wordText(bytes: Uint8Array): string {
  try {
    const part = unzipSync(bytes)["word/document.xml"];
    return part ? docxText(strFromU8(part)) : "";
  } catch {
    return "";
  }
}

export const DOCUMENT_TOOLS: ToolDef[] = [
  {
    name: "get_document",
    description:
      "Read ONE document: its title, type, status, client, document number, whether it is shared, and its " +
      "words. For a Press (Word) document the words come back as plain text, one paragraph a line (use " +
      "read_press_text for its priced lines and signing roles too). An older Blocks document comes back as its " +
      "sections. `list_documents` gives you the ids.",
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
      const line = `${doc.title} — ${doc.documentType}, ${doc.status}${doc.isShared ? ", shared" : ""}.`;
      if (doc.documentType === "PRESS") {
        const text = doc.pressDoc ? wordText(new Uint8Array(doc.pressDoc)) : "";
        return textResult(
          {
            id: doc.id,
            title: doc.title,
            documentType: doc.documentType,
            documentNumber: doc.documentNumber,
            status: doc.status,
            clientId: doc.clientId,
            clientName: doc.clientName,
            productName: doc.productName,
            summary: doc.summary,
            labels: doc.labels,
            isShared: doc.isShared,
            archivedAt: doc.archivedAt,
            updatedAt: doc.updatedAt,
            editUrl: documentHref(doc),
            words: text.split(/\s+/).filter(Boolean).length,
            text,
          },
          line,
        );
      }
      // An older Blocks document (or a deck): its sections, as before. These still open in Docs.
      // Costs only for those who may see them, as loadDocumentForViewer does for the editor (§430):
      // without the option the serializer returned every priced line to anyone who could reach it.
      return textResult(serializeProposal(doc, { canViewCosts: canViewCosts(user) }), line);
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
      // A public, no-login link is the high-risk docs.share, as POST /api/documents/[id]/share
      // checks (§430). 'Manage documents' alone never minted one in the app.
      assertCan(user, canShareDocs, "share documents publicly");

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
      "Get a document out of Foundry, and say where. DOCX (the default for a Press document) returns the " +
      "address of the Word file itself. SHARE_LINK mints the tokenised client link, the same as " +
      "share_document. PDF and PRINT are for older Blocks documents only: a Press document prints from Press " +
      "(File → Print, or Save as PDF). Every address needs your Foundry session, except a share link, where the " +
      "token is the credential.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string" },
        format: {
          type: "string",
          enum: ["DOCX", "SHARE_LINK", "PDF", "PRINT"],
          description: "Default DOCX for a Press document, PDF for an older Blocks one.",
        },
      },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = z
        .object({
          documentId: z.string().min(1),
          format: z.enum(["DOCX", "SHARE_LINK", "PDF", "PRINT"]).optional(),
        })
        .parse(args);
      const doc = await reachable(user, parsed.documentId);
      assertCanManage(user, "export a document");
      const isPress = doc.documentType === "PRESS";
      const format = parsed.format ?? (isPress ? "DOCX" : "PDF");

      // SHARE_LINK is not really an export: it is the share toggle wearing an export's name.
      if (format === "SHARE_LINK") {
        // The same docs.share gate as share_document (§430), or this is its side door.
        assertCan(user, canShareDocs, "share documents publicly");
        const { shareToken, url } = await enableDocumentShare(parsed.documentId);
        return textResult({ format, shareToken, url }, `${doc.title} is shared at a tokenised link.`);
      }

      if (format === "DOCX") {
        if (!isPress) {
          throw new Error(`${doc.title} is a ${doc.documentType} document, not a Word file. Use PDF or PRINT for it.`);
        }
        const stored = await prisma.document.findUniqueOrThrow({ where: { id: parsed.documentId }, select: { pressDoc: true } });
        if (!stored.pressDoc) throw new Error(`${doc.title} has no Word file yet. Open it in Press once, then try again.`);
        const url = `/api/documents/${parsed.documentId}/file`;
        return textResult(
          { format, url, bytes: stored.pressDoc.byteLength, editUrl: documentHref(doc) },
          `The Word file of ${doc.title} downloads from ${url} when you are signed in to Foundry.`,
        );
      }

      // PDF and PRINT draw a sectioned (Blocks) document. A Press document is already a file, and
      // prints from its own editor.
      if (isFileBacked(doc.documentType)) {
        throw new Error(
          `${doc.title} is a ${doc.documentType} document, so it prints from its own editor (File → Print, or Save as PDF). Use DOCX for the Word file.`,
        );
      }

      // PDF used to record a PENDING row and say it would "complete shortly after". Nothing ever
      // completed it: the real PDF is rendered on demand by `/api/proposals/[id]/pdf` (§238).
      if (format === "PDF") {
        const shared = await prisma.document.findUniqueOrThrow({
          where: { id: parsed.documentId },
          select: { isShared: true, shareToken: true },
        });
        // The renderer points Chromium at the PUBLIC `/docs/<token>` view, because /app needs a
        // session Chromium cannot carry. No share, no page to render.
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
        return textResult(record, `PDF of ${doc.title} is ready at ${url} — open it signed in to Foundry.`);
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
      "lines, `| … |` tables, `>` callouts, `[text](https://…)` links, and `**bold**` / `*italic*` / " +
      "`code` within a line. Images are not supported: add them in Press itself. To add to the end " +
      "instead, use append_press_content. " +
      "Only works on a PRESS document made from the Press template. Needs the 'Manage " +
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
          `${doc.title} is a ${doc.documentType} document. set_press_content only writes a PRESS (Word) document; an older Blocks document is edited in Docs.`,
        );
      }

      // Out for signature, or signed: the app refuses the same edit (§467).
      const locked = await pressEditLock(parsed.documentId);
      if (locked) throw new Error(locked);

      const stored = await prisma.document.findUniqueOrThrow({
        where: { id: parsed.documentId },
        select: { pressDoc: true },
      });
      if (!stored.pressDoc) {
        throw new Error(`${doc.title} has no Word file yet. Open it in Press once, then try again.`);
      }

      let bytes: Uint8Array;
      try {
        bytes = setPressBody(new Uint8Array(stored.pressDoc), parsed.markdown, await pressBodyOptionsFor(user.workspaceId));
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
    name: "list_signature_requests",
    description:
      "Who has been asked to sign a document, and who has. Returns each signature request with " +
      "its signers, their status and when they signed. Read-only: send a Press document for " +
      "signature with send_press_for_signature, and see one in flight with get_press_signing.",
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
      "which sections (or, for a Press document, which pages) held attention, and which links were " +
      "clicked; pages and clicks for Admins and Super Admins only. Only meaningful once the document has been shared and " +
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
      // Time per page and link clicks: Admins and Super Admins only, as in the app (§338).
      return textResult(canUseBusinessSuite(user) ? analytics : withoutPageDetail(analytics), `Read activity for ${doc.title}.`);
    },
  },
  {
    name: "delete_document",
    description:
      "Permanently delete a document, with its sections, costs, versions and view history. This " +
      "cannot be undone — prefer archiving (archive_document) unless the " +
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
