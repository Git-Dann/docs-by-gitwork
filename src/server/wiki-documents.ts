/**
 * wiki-documents.ts — the wiki Documents section: a clean list of a client's docs.
 *
 * Three kinds: FOUNDRY (a link to a Foundry doc), LINK (Google Docs / any URL),
 * FILE (an uploaded file stored inline as bytea, served via a token-gated route).
 * The DTO deliberately exposes a display `host`/`fileName`, never the raw URL, so
 * the public board shows tidy titled cards. Figma lives in the Designs card, not here.
 */

import type { WikiDocumentKind } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { documentVisibleWhere, type DocsViewer } from "@/lib/document-access";
import { bytesForPrisma } from "@/lib/prisma-bytes";
import { enableDocumentShare } from "@/server/documents";
import { isHostOrSubdomain } from "@/lib/linear-text";

export interface WikiDocumentDTO {
  id: string;
  title: string;
  kind: WikiDocumentKind;
  /** External/Foundry URL (LINK/FOUNDRY). Null for FILE — the UI builds a download path. */
  url: string | null;
  /** Display domain for LINK cards (e.g. "docs.google.com"). Null otherwise. */
  host: string | null;
  fileName: string | null;
  fileSize: number | null;
  addedAt: string;
}

export interface WikiDocumentsSection {
  enabled: boolean;
  documents: WikiDocumentDTO[];
}

/** Max upload size kept inline in the DB. */
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Foundry doc share links are labelled distinctly from generic external links. */
function deriveLinkKind(url: string): WikiDocumentKind {
  try {
    const u = new URL(url);
    if (isHostOrSubdomain(u.hostname, "gitwork.co.uk") && u.pathname.includes("/docs/")) {
      return "FOUNDRY";
    }
  } catch {
    /* fall through */
  }
  return "LINK";
}

function toDTO(d: {
  id: string;
  title: string;
  kind: WikiDocumentKind;
  url: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: Date;
}): WikiDocumentDTO {
  return {
    id: d.id,
    title: d.title,
    kind: d.kind,
    url: d.kind === "FILE" ? null : d.url,
    host: d.kind === "FILE" ? null : d.url ? hostOf(d.url) : null,
    fileName: d.fileName,
    fileSize: d.fileSize,
    addedAt: d.createdAt.toISOString(),
  };
}

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const LIST_SELECT = {
  id: true,
  title: true,
  kind: true,
  url: true,
  fileName: true,
  fileSize: true,
  createdAt: true,
} as const satisfies Prisma.WikiDocumentSelect;

export async function loadWikiDocuments(clientId: string): Promise<WikiDocumentsSection> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: {
      documentsEnabled: true,
      documents: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
        select: LIST_SELECT,
      },
    },
  });
  if (!wiki) return { enabled: false, documents: [] };
  return { enabled: wiki.documentsEnabled, documents: wiki.documents.map(toDTO) };
}

async function ensureWiki(clientId: string): Promise<string> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true },
  });
  return wiki.id;
}

export async function setWikiDocumentsEnabled(clientId: string, enabled: boolean): Promise<void> {
  const id = await ensureWiki(clientId);
  await prisma.clientWiki.update({ where: { id }, data: { documentsEnabled: enabled } });
}

export interface CreateLinkInput {
  title: string;
  url: string;
}
export interface CreateFileInput {
  title: string;
  data: Buffer;
  fileName: string;
  fileMime: string;
}

/** Add a link/Foundry-doc document. Kind is auto-derived from the URL. */
export async function createLinkDocument(
  clientId: string,
  input: CreateLinkInput,
): Promise<WikiDocumentDTO> {
  const wikiId = await ensureWiki(clientId);
  const url = input.url.trim();
  const max = await prisma.wikiDocument.aggregate({ where: { wikiId }, _max: { sortOrder: true } });
  const doc = await prisma.wikiDocument.create({
    data: {
      wikiId,
      title: input.title.trim(),
      kind: deriveLinkKind(url),
      url,
      sortOrder: (max._max.sortOrder ?? 0) + 1,
    },
    select: LIST_SELECT,
  });
  await prisma.clientWiki.update({ where: { id: wikiId }, data: { documentsEnabled: true } });
  return toDTO(doc);
}

/** Add an uploaded file document (stored inline). */
export async function createFileDocument(
  clientId: string,
  input: CreateFileInput,
): Promise<WikiDocumentDTO> {
  const wikiId = await ensureWiki(clientId);
  const max = await prisma.wikiDocument.aggregate({ where: { wikiId }, _max: { sortOrder: true } });
  const doc = await prisma.wikiDocument.create({
    data: {
      wikiId,
      title: input.title.trim() || input.fileName,
      kind: "FILE",
      fileData: bytesForPrisma(input.data),
      fileName: input.fileName,
      fileMime: input.fileMime,
      fileSize: input.data.byteLength,
      sortOrder: (max._max.sortOrder ?? 0) + 1,
    },
    select: LIST_SELECT,
  });
  await prisma.clientWiki.update({ where: { id: wikiId }, data: { documentsEnabled: true } });
  return toDTO(doc);
}

export async function updateDocument(
  clientId: string,
  docId: string,
  input: { title?: string; url?: string },
): Promise<WikiDocumentDTO | null> {
  const existing = await prisma.wikiDocument.findFirst({
    where: { id: docId, wiki: { clientId } },
    select: { id: true, kind: true },
  });
  if (!existing) return null;
  const updated = await prisma.wikiDocument.update({
    where: { id: docId },
    data: {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      // URL is only meaningful for link/Foundry docs; re-derive the kind.
      ...(input.url !== undefined && existing.kind !== "FILE"
        ? { url: input.url.trim(), kind: deriveLinkKind(input.url.trim()) }
        : {}),
    },
    select: LIST_SELECT,
  });
  return toDTO(updated);
}

/**
 * Add a Foundry Document to this client's wiki Documents section (the Portal "Add to wiki"
 * action). The wiki entry links to the doc's public `/docs/[token]` page, so the doc is shared
 * (token minted if needed) — that's the view-only surface the client opens. Idempotent: a doc
 * already in this wiki is updated in place (deduped by `documentId`), never duplicated. Enabling
 * a doc also flips the Documents section on so it shows.
 *
 * Only a document that belongs to this client resolves. A doc not yet FK-linked (matched to the
 * client by name only in the Portal list) is linked here, since adding it is an explicit
 * association. Returns null if the document doesn't exist / isn't this client's.
 */
/**
 * Documents that can be added to this client's wiki — deliberately the exact set
 * `addDocumentToWiki` accepts: docs already FK-linked to this client, PLUS docs
 * not yet assigned to any client (adding one is the explicit association, and the
 * add path assigns it).
 *
 * Why this exists: the picker used to list only the client-detail `proposals`
 * array, which is docs matched to the client by FK or by name. Most documents in
 * practice have no client set at all, so they were never offered even though the
 * server would happily accept them — the "I can't link Foundry docs" dead end.
 * A doc belonging to a DIFFERENT client is still excluded: the add path rejects
 * it, and silently reassigning another client's document would be wrong.
 *
 * Already-mirrored docs are filtered out so the list is only things you can act on.
 */
export async function listLinkableDocuments(clientId: string, viewer: DocsViewer = null): Promise<
  Array<{ id: string; title: string; documentType: string; clientName: string | null; unassigned: boolean }>
> {
  const client = await prisma.workspaceClient.findUnique({
    where: { id: clientId },
    select: { workspaceId: true },
  });
  if (!client) return [];

  const wiki = await prisma.clientWiki.findUnique({ where: { clientId }, select: { id: true } });
  const alreadyLinked = wiki
    ? await prisma.wikiDocument.findMany({
        where: { wikiId: wiki.id, documentId: { not: null } },
        select: { documentId: true },
      })
    : [];
  const linkedIds = new Set(alreadyLinked.map((row) => row.documentId).filter(Boolean) as string[]);

  const docs = await prisma.document.findMany({
    where: {
      workspaceId: client.workspaceId,
      archivedAt: null,
      OR: [{ clientId }, { clientId: null }],
      ...(linkedIds.size > 0 ? { id: { notIn: [...linkedIds] } } : {}),
      // Only what the person picking can see in Docs (§279).
      AND: [documentVisibleWhere(viewer)],
    },
    select: { id: true, title: true, documentType: true, clientId: true, clientName: true },
    orderBy: [{ clientId: "asc" }, { updatedAt: "desc" }],
    take: 100,
  });

  return docs.map((doc) => ({
    id: doc.id,
    title: doc.title,
    documentType: String(doc.documentType),
    clientName: doc.clientName,
    unassigned: doc.clientId === null,
  }));
}

export async function addDocumentToWiki(
  clientId: string,
  documentId: string,
): Promise<WikiDocumentDTO | null> {
  // An unassigned document is only this client's to take inside the same business.
  const client = await prisma.workspaceClient.findUnique({ where: { id: clientId }, select: { workspaceId: true } });
  if (!client) return null;
  const doc = await prisma.document.findFirst({
    where: { id: documentId, workspaceId: client.workspaceId, OR: [{ clientId }, { clientId: null }] },
    select: { id: true, title: true, clientId: true },
  });
  if (!doc) return null;

  if (doc.clientId !== clientId) {
    await prisma.document.update({ where: { id: doc.id }, data: { clientId } });
  }

  // The wiki card opens the public share page; ensure the doc is shared (idempotent — keeps any
  // existing token so previously-distributed links keep working).
  const { url } = await enableDocumentShare(documentId);

  const wikiId = await ensureWiki(clientId);
  const existing = await prisma.wikiDocument.findFirst({
    where: { wikiId, documentId },
    select: { id: true },
  });
  const data = { title: doc.title, kind: "FOUNDRY" as const, url, documentId };
  let saved;
  if (existing) {
    saved = await prisma.wikiDocument.update({
      where: { id: existing.id },
      data,
      select: LIST_SELECT,
    });
  } else {
    const max = await prisma.wikiDocument.aggregate({
      where: { wikiId },
      _max: { sortOrder: true },
    });
    saved = await prisma.wikiDocument.create({
      data: { wikiId, ...data, sortOrder: (max._max.sortOrder ?? 0) + 1 },
      select: LIST_SELECT,
    });
  }
  await prisma.clientWiki.update({ where: { id: wikiId }, data: { documentsEnabled: true } });
  return toDTO(saved);
}

/** Remove the wiki entry that mirrors a given Foundry Document (Portal "Remove from wiki"). */
export async function removeDocumentFromWiki(
  clientId: string,
  documentId: string,
): Promise<boolean> {
  const res = await prisma.wikiDocument.deleteMany({
    where: { documentId, wiki: { clientId } },
  });
  return res.count > 0;
}

export async function deleteDocument(clientId: string, docId: string): Promise<boolean> {
  const res = await prisma.wikiDocument.deleteMany({ where: { id: docId, wiki: { clientId } } });
  return res.count > 0;
}

/** Fetch an uploaded file's bytes, scoped to the client (internal download). */
export async function getDocumentFileByClient(
  clientId: string,
  docId: string,
): Promise<{ data: Buffer; mime: string; fileName: string } | null> {
  const doc = await prisma.wikiDocument.findFirst({
    where: { id: docId, wiki: { clientId }, kind: "FILE" },
    select: { fileData: true, fileMime: true, fileName: true },
  });
  if (!doc?.fileData) return null;
  return {
    data: Buffer.from(doc.fileData),
    mime: doc.fileMime ?? "application/octet-stream",
    fileName: doc.fileName ?? "download",
  };
}

/** Types a browser can show without running anything. Everything else downloads. */
const INLINE_SAFE_MIME = /^(application\/pdf|image\/(png|jpe?g|gif|webp|avif))$/i;

/**
 * Headers for an uploaded wiki document. The type is whatever the uploader's browser said, so
 * HTML or SVG served inline from Foundry's origin would run as a page with the viewer's
 * session: only a safe type opens inline, and nothing is ever allowed to script.
 */
export function wikiDocumentFileHeaders(mime: string, fileName: string): Record<string, string> {
  const inline = INLINE_SAFE_MIME.test(mime);
  return {
    "Content-Type": inline ? mime : "application/octet-stream",
    // The plain name for old clients, the real one (spaces, accents) for the rest.
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${fileName.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    "Cache-Control": "private, max-age=60",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
}

/**
 * Fetch an uploaded file through a wiki link. Only a link that is still shared: the whole-wiki
 * link while sharing is on, or a link shared for the Documents section itself (a link for
 * another section never reaches the files). Who may use it is the route's check.
 */
export async function getDocumentFileByToken(
  token: string,
  docId: string,
): Promise<{ wikiId: string; data: Buffer; mime: string; fileName: string } | null> {
  let wiki: { id: string } | null = await prisma.clientWiki.findFirst({
    where: { shareToken: token, shareEnabled: true },
    select: { id: true },
  });
  if (!wiki) {
    const bySection = await prisma.clientWiki.findFirst({
      where: { pageShareTokens: { has: token } },
      select: { id: true, pageShares: true },
    });
    const map =
      bySection?.pageShares && typeof bySection.pageShares === "object" ? (bySection.pageShares as Record<string, string>) : {};
    wiki = bySection && map.documents === token ? { id: bySection.id } : null;
  }
  if (!wiki) return null;
  const doc = await prisma.wikiDocument.findFirst({
    where: { id: docId, wikiId: wiki.id, kind: "FILE" },
    select: { fileData: true, fileMime: true, fileName: true },
  });
  if (!doc?.fileData) return null;
  return {
    wikiId: wiki.id,
    data: Buffer.from(doc.fileData),
    mime: doc.fileMime ?? "application/octet-stream",
    fileName: doc.fileName ?? "download",
  };
}
