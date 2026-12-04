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

import { z } from "zod";
import { prisma } from "@/lib/prisma";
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
      "Queue an export of a document and return the export record. PDF is produced asynchronously, " +
      "so it comes back PENDING and completes shortly after; PRINT is ready immediately. " +
      "SHARE_LINK is not a file — it mints the tokenised client link, the same as share_document. " +
      "There is no DOCX export: a Press document already IS a .docx, so download it instead.",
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

      const record = await prisma.export.create({
        data: {
          documentId: parsed.documentId,
          format,
          status: format === "PDF" ? "PENDING" : "READY",
          completedAt: format === "PDF" ? null : new Date(),
        },
        select: { id: true, format: true, status: true, requestedAt: true, completedAt: true },
      });
      return textResult(
        record,
        `${format} export of ${doc.title} is ${record.status.toLowerCase()}.`,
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
