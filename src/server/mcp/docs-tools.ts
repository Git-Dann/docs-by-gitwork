/**
 * Docs over MCP, Press-first (§409): copy a document, archive or restore one, and put one in a
 * client's wiki. The rest of the Docs tools are in `document-tools.ts` (read, share, export,
 * delete) and `press-tools.ts` (the Word file itself and the business suite).
 *
 * Same rules as the app: `reachable` (the client and type gates), the 'Manage documents'
 * permission for any change, and the client's own permission for its wiki.
 */

import { restoredStatus } from "@/lib/document-restore";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { documentHref } from "@/lib/document-href";
import { resolveDocumentOwnerName } from "@/lib/document-owner";
import { allowedDocTypesForUser, assertCan, canManageClients, canShareDocs, type EffectiveUser } from "@/server/auth/effective-user";
import { createWithDocumentNumber } from "@/server/documents";
import { requireDocumentManager } from "@/server/documents-scope";
import { assertCanManage, reachable } from "@/server/mcp/document-tools";
import type { ToolDef } from "@/server/mcp/tool-kit";
import { addDocumentToWiki, removeDocumentFromWiki } from "@/server/wiki-documents";
import { metadataForCopy } from "@/lib/document-copy";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };

export interface DocsToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => Result;
}

export function buildDocsTools({ resolveClient, textResult }: DocsToolDeps): ToolDef[] {
  return [
    {
      name: "duplicate_document",
      description:
        "Copy a Press (Word) document into a new DRAFT with its own number: the whole Word file, its labels and " +
        "its priced lines, but not its share link, signatures, views or an invoice's paid date. A copied quote is a " +
        "new quote; a copied invoice is a plain Press document, so it never counts as a second invoice in Money " +
        "(raise a new one with create_press_follow_up). Pass `client` to " +
        "make the copy for another client, and `title` to name it (default: the original's title with \"(Copy)\"). " +
        "Older Blocks documents are copied in Docs. Needs the 'Manage documents' permission.",
      inputSchema: {
        type: "object",
        properties: {
          documentId: { type: "string", description: "The document to copy." },
          title: { type: "string", description: "The copy's title. Optional." },
          client: { type: "string", description: "Client slug, name or id the copy is for. Optional: the original's client." },
        },
        required: ["documentId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z
          .object({ documentId: z.string().min(1), title: z.string().trim().min(1).max(200).optional(), client: z.string().min(1).optional() })
          .strict()
          .parse(args);
        const doc = await reachable(user, p.documentId);
        assertCanManage(user, "copy a document");
        if (doc.documentType !== "PRESS") {
          throw new Error(`${doc.title} is an older ${doc.documentType} document. Copy it in Docs (its ⋯ menu → Duplicate).`);
        }
        const original = await prisma.document.findUniqueOrThrow({
          where: { id: p.documentId },
          select: { workspaceId: true, ownerId: true, title: true, productName: true, clientId: true, clientName: true, summary: true, labels: true, metadata: true, pressDoc: true, visibility: true },
        });
        if (!original.pressDoc) throw new Error(`${doc.title} has no Word file yet. Open it in Press once, then try again.`);
        let clientId = original.clientId;
        let clientName = original.clientName;
        if (p.client) {
          const c = await resolveClient(user, p.client);
          clientId = c.id;
          clientName = c.name;
        }
        if (!allowedDocTypesForUser(user).includes("PRESS")) throw new Error("Document not found.");
        const owner = resolveDocumentOwnerName(user, null);
        // Retried past a number another business holds (see `createWithDocumentNumber`).
        const copy = await createWithDocumentNumber(original.workspaceId, "PRESS", (documentNumber) => prisma.document.create({
          data: {
            workspaceId: original.workspaceId,
            ownerId: user.id ?? original.ownerId,
            documentType: "PRESS",
            documentNumber,
            status: "DRAFT",
            title: p.title ?? `${original.title.replace(/ \(Copy\)$/, "")} (Copy)`,
            productName: original.productName,
            clientId,
            clientName,
            summary: original.summary,
            labels: (original.labels as Prisma.InputJsonValue | null) ?? Prisma.JsonNull,
            metadata: metadataForCopy(original.metadata, owner) as Prisma.InputJsonValue,
            pressDoc: original.pressDoc,
            visibility: original.visibility,
            version: "v1.0",
          },
          select: { id: true, title: true, documentNumber: true, documentType: true, status: true },
        }));
        return textResult(
          { ...copy, editUrl: documentHref(copy) },
          `Copied ${doc.title} as ${copy.documentNumber}: "${copy.title}"${clientName && p.client ? ` for ${clientName}` : ""}.`,
        );
      },
    },
    {
      name: "archive_document",
      description:
        "Archive a document, as Docs' Archive does (it leaves the library and keeps everything), or bring an " +
        "archived one back with `archived: false` (as a DRAFT, or as ACCEPTED/DECLINED if the client had answered). Prefer this to delete_document. Needs the 'Manage " +
        "documents' permission.",
      inputSchema: {
        type: "object",
        properties: {
          documentId: { type: "string" },
          archived: { type: "boolean", description: "true to archive (default), false to restore." },
        },
        required: ["documentId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), archived: z.boolean().optional() }).strict().parse(args);
        const doc = await reachable(user, p.documentId);
        assertCanManage(user, "archive a document");
        const archive = p.archived !== false;
        // Theirs, or they're an admin: the app's own Archive rule (§279).
        await requireDocumentManager(p.documentId, user, archive ? "archive it" : "restore it");
        const current = await prisma.document.findUniqueOrThrow({ where: { id: p.documentId }, select: { status: true, acceptedAt: true, declinedAt: true } });
        if (!archive && current.status !== "ARCHIVED") return textResult({ id: doc.id, status: current.status }, `${doc.title} isn't archived.`);
        const updated = await prisma.document.update({
          where: { id: p.documentId },
          data: archive ? { status: "ARCHIVED", archivedAt: new Date() } : { status: restoredStatus(current), archivedAt: null },
          select: { id: true, status: true, archivedAt: true },
        });
        return textResult(updated, archive ? `Archived ${doc.title}.` : `Restored ${doc.title} (${updated.status}).`);
      },
    },
    {
      name: "add_document_to_wiki",
      description:
        "Put a document in its client's wiki, in Documents, as Portal's \"Add to wiki\" does: it is shared (an " +
        "existing link keeps working) and listed for the client. A client-less document is moved to that client. " +
        "Pass `remove: true` to take it out of the wiki again (its share link stays as it is; use share_document " +
        "to turn that off). Needs permission to manage clients, and 'Share documents' to add one.",
      inputSchema: {
        type: "object",
        properties: {
          documentId: { type: "string" },
          client: { type: "string", description: "Client slug, name or id. Optional when the document already has a client." },
          remove: { type: "boolean", description: "true to remove it from the wiki instead." },
        },
        required: ["documentId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = z.object({ documentId: z.string().min(1), client: z.string().min(1).optional(), remove: z.boolean().optional() }).strict().parse(args);
        if (!canManageClients(user)) throw new Error("You need permission to manage clients to change a client's wiki.");
        const doc = await reachable(user, p.documentId);
        let clientId = doc.clientId;
        let clientLabel = "its client";
        if (p.client) {
          const c = await resolveClient(user, p.client);
          if (doc.clientId && doc.clientId !== c.id) throw new Error(`${doc.title} belongs to another client. Move it first with update_document.`);
          clientId = c.id;
          clientLabel = c.name;
        }
        if (!clientId) throw new Error(`${doc.title} has no client. Say which client's wiki with \`client\`.`);
        if (!p.client) {
          // Still check the caller may act for this client, as resolveClient would.
          const c = await prisma.workspaceClient.findFirst({ where: { id: clientId, workspaceId: user.workspaceId }, select: { slug: true, name: true } });
          if (!c) throw new Error("Document not found.");
          await resolveClient(user, c.slug);
          clientLabel = c.name;
        }
        if (p.remove) {
          const removed = await removeDocumentFromWiki(clientId, doc.id);
          return textResult({ removed }, removed ? `Took ${doc.title} out of ${clientLabel}'s wiki.` : `${doc.title} wasn't in ${clientLabel}'s wiki.`);
        }
        assertCanManage(user, "share a document");
        // On the wiki the client can read it, so this is sharing it publicly, as the route says.
        assertCan(user, canShareDocs, "put a document on a client's wiki");
        const entry = await addDocumentToWiki(clientId, doc.id);
        if (!entry) throw new Error("Document not found.");
        return textResult(entry, `${doc.title} is in ${clientLabel}'s wiki, under Documents.`);
      },
    },
  ];
}
