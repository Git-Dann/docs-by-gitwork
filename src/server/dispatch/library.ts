/**
 * Dispatch's library (§245): store, read, find. Super Admins manage it in Settings → Knowledge
 * base; Dispatch reads it through library_search / library_read, for Admins (or for everyone,
 * file by file).
 *
 * ⚠️ `LibraryFile.file` holds the upload itself (up to 20 MB) and `text` up to 2M characters.
 * Lists select fields by name and never include either (the avatar-blob rule).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  LIBRARY_MAX_BYTES,
  detectKind,
  scorePassage,
  searchWords,
  snippetAround,
  tidyText,
  titleFromFileName,
  toPassages,
  type LibraryAudience,
  type LibraryKind,
  type LibraryStatus,
} from "@/lib/dispatch/library";
import { readLibraryFile } from "./library-read";

/** One row of the library, as the Settings table shows it. Never the file or its text. */
export interface LibraryRow {
  id: string;
  title: string;
  fileName: string;
  kind: LibraryKind;
  sizeBytes: number;
  charCount: number;
  status: LibraryStatus;
  statusDetail: string | null;
  audience: LibraryAudience;
  version: number;
  citedCount: number;
  lastCitedAt: string | null;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

const ROW_SELECT = {
  id: true,
  title: true,
  fileName: true,
  kind: true,
  sizeBytes: true,
  charCount: true,
  status: true,
  statusDetail: true,
  audience: true,
  version: true,
  citedCount: true,
  lastCitedAt: true,
  uploadedById: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.LibraryFileSelect;

type RowFields = {
  id: string; title: string; fileName: string; kind: string; sizeBytes: number; charCount: number; status: string;
  statusDetail: string | null; audience: string; version: number; citedCount: number; lastCitedAt: Date | null;
  uploadedById: string | null; createdAt: Date; updatedAt: Date;
};

function toRow(r: RowFields, names: Map<string, string>): LibraryRow {
  return {
    id: r.id,
    title: r.title,
    fileName: r.fileName,
    kind: r.kind as LibraryKind,
    sizeBytes: r.sizeBytes,
    charCount: r.charCount,
    status: r.status as LibraryStatus,
    statusDetail: r.statusDetail,
    audience: r.audience === "everyone" ? "everyone" : "admins",
    version: r.version,
    citedCount: r.citedCount,
    lastCitedAt: r.lastCitedAt?.toISOString() ?? null,
    uploadedBy: r.uploadedById ? (names.get(r.uploadedById) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

async function namesFor(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((i): i is string => !!i))];
  if (!unique.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, email: true } });
  return new Map(users.map((u) => [u.id, u.name || u.email]));
}

export interface LibraryList {
  files: LibraryRow[];
  totals: { files: number; ready: number; processing: number; review: number; failed: number; passages: number };
}

/** Every file in the workspace's library, newest first. Filtering happens in the browser. */
export async function listLibrary(workspaceId: string): Promise<LibraryList> {
  const [rows, passages] = await Promise.all([
    prisma.libraryFile.findMany({ where: { workspaceId }, select: ROW_SELECT, orderBy: { updatedAt: "desc" }, take: 2000 }),
    prisma.libraryPassage.count({ where: { workspaceId } }),
  ]);
  const names = await namesFor(rows.map((r) => r.uploadedById));
  const files = rows.map((r) => toRow(r, names));
  const count = (s: LibraryStatus) => files.filter((f) => f.status === s).length;
  return {
    files,
    totals: { files: files.length, ready: count("ready"), processing: count("processing"), review: count("review"), failed: count("failed"), passages },
  };
}

export async function getLibraryRow(workspaceId: string, id: string): Promise<LibraryRow | null> {
  const r = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: ROW_SELECT });
  if (!r) return null;
  return toRow(r, await namesFor([r.uploadedById]));
}

/** Read a stored file's bytes into text and passages, and record how it went. Never throws. */
async function processFile(workspaceId: string, id: string): Promise<void> {
  const f = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { kind: true, mimeType: true, file: true } });
  if (!f) return;
  try {
    const read = await readLibraryFile(workspaceId, f.kind as LibraryKind, f.mimeType, Buffer.from(f.file));
    const { text, cut } = tidyText(read.text);
    const passages = text ? toPassages(text) : [];
    const detail = cut ? "It's very long, so only the first 2 million characters were kept." : read.detail;
    await prisma.$transaction([
      prisma.libraryPassage.deleteMany({ where: { fileId: id } }),
      prisma.libraryPassage.createMany({ data: passages.map((p, i) => ({ fileId: id, workspaceId, position: i, text: p })) }),
      prisma.libraryFile.update({
        where: { id },
        data: { text, charCount: text.length, status: cut ? "review" : read.status, statusDetail: detail },
      }),
    ]);
  } catch (err) {
    await prisma.libraryPassage.deleteMany({ where: { fileId: id } });
    await prisma.libraryFile.update({
      where: { id },
      data: { status: "failed", statusDetail: err instanceof Error ? err.message.slice(0, 300) : "It couldn't be read.", text: null, charCount: 0 },
    });
  }
}

export type UploadOutcome =
  | { kind: "saved"; file: LibraryRow }
  | { kind: "conflict"; existing: { id: string; title: string; version: number } }
  | { kind: "refused"; message: string };

/**
 * Store an upload and read it. `onMatch` decides what happens when a file with the same name is
 * already in the library: ask (the default: nothing is saved, the caller asks), version (it
 * replaces that file, which keeps its id, settings and citations and goes up a version) or both.
 */
export async function uploadToLibrary(input: {
  workspaceId: string;
  userId: string;
  fileName: string;
  bytes: Buffer;
  audience: LibraryAudience;
  onMatch: "ask" | "version" | "both";
}): Promise<UploadOutcome> {
  const fileName = input.fileName.replace(/[/\\]/g, "_").slice(0, 200) || "file";
  if (input.bytes.length === 0) return { kind: "refused", message: "That file is empty." };
  if (input.bytes.length > LIBRARY_MAX_BYTES) return { kind: "refused", message: "That file is over 20 MB. Split it, or save a smaller copy, and upload that." };
  const detected = detectKind(fileName, input.bytes);
  if ("error" in detected) return { kind: "refused", message: detected.error };

  const match =
    input.onMatch === "both"
      ? null
      : await prisma.libraryFile.findFirst({
          where: { workspaceId: input.workspaceId, fileName: { equals: fileName, mode: "insensitive" } },
          select: { id: true, title: true, version: true },
          orderBy: { updatedAt: "desc" },
        });
  if (match && input.onMatch === "ask") return { kind: "conflict", existing: match };

  const common = {
    fileName,
    kind: detected.kind,
    mimeType: detected.mime,
    sizeBytes: input.bytes.length,
    file: new Uint8Array(input.bytes),
    status: "processing",
    statusDetail: null,
    uploadedById: input.userId,
  };
  const id = match
    ? (await prisma.libraryFile.update({ where: { id: match.id }, data: { ...common, version: { increment: 1 } }, select: { id: true } })).id
    : (
        await prisma.libraryFile.create({
          data: { ...common, workspaceId: input.workspaceId, title: titleFromFileName(fileName), audience: input.audience },
          select: { id: true },
        })
      ).id;
  await processFile(input.workspaceId, id);
  const row = await getLibraryRow(input.workspaceId, id);
  if (!row) return { kind: "refused", message: "It was saved, then couldn't be found." };
  return { kind: "saved", file: row };
}

/** Read a file again from what was uploaded (after a key is added, or the reader improves). */
export async function rereadLibraryFile(workspaceId: string, id: string): Promise<LibraryRow | null> {
  const exists = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { id: true } });
  if (!exists) return null;
  await prisma.libraryFile.update({ where: { id }, data: { status: "processing", statusDetail: null } });
  await processFile(workspaceId, id);
  return getLibraryRow(workspaceId, id);
}

export async function updateLibraryFile(workspaceId: string, id: string, patch: { title?: string; audience?: LibraryAudience }): Promise<LibraryRow | null> {
  const exists = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { id: true } });
  if (!exists) return null;
  await prisma.libraryFile.update({
    where: { id },
    data: { ...(patch.title ? { title: patch.title.trim().slice(0, 200) } : {}), ...(patch.audience ? { audience: patch.audience } : {}) },
  });
  return getLibraryRow(workspaceId, id);
}

/** Delete files and their passages. Returns how many went. */
export async function deleteLibraryFiles(workspaceId: string, ids: string[]): Promise<number> {
  const owned = await prisma.libraryFile.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true } });
  const keep = owned.map((o) => o.id);
  if (!keep.length) return 0;
  await prisma.$transaction([
    prisma.libraryPassage.deleteMany({ where: { fileId: { in: keep } } }),
    prisma.libraryFile.deleteMany({ where: { id: { in: keep } } }),
  ]);
  return keep.length;
}

export async function libraryDownload(workspaceId: string, id: string) {
  return prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { fileName: true, mimeType: true, file: true } });
}

/** The start of a file's text, for the Settings preview. */
export async function libraryPreview(workspaceId: string, id: string, chars = 6000): Promise<{ text: string; total: number } | null> {
  const f = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { text: true, charCount: true } });
  if (!f) return null;
  return { text: (f.text ?? "").slice(0, chars), total: f.charCount };
}

// ─── For Dispatch ────────────────────────────────────────────────────────────

const audienceWhere = (allowAdmins: boolean) => (allowAdmins ? {} : { audience: "everyone" });

export interface LibraryHit {
  fileId: string;
  title: string;
  fileName: string;
  position: number;
  snippet: string;
}

/**
 * The passages that best answer a question, at most `limit`, from files this person may read.
 * Passages must hold at least one word; a passage with every word ranks first.
 */
export async function searchLibrary(workspaceId: string, query: string, allowAdmins: boolean, limit = 6): Promise<LibraryHit[]> {
  const words = searchWords(query);
  if (!words.length) return [];
  const files = await prisma.libraryFile.findMany({
    where: { workspaceId, status: { in: ["ready", "review"] }, ...audienceWhere(allowAdmins) },
    select: { id: true, title: true, fileName: true },
  });
  if (!files.length) return [];
  const byId = new Map(files.map((f) => [f.id, f]));
  const passages = await prisma.libraryPassage.findMany({
    where: { workspaceId, fileId: { in: [...byId.keys()] }, OR: words.map((w) => ({ text: { contains: w, mode: "insensitive" as const } })) },
    select: { fileId: true, position: true, text: true },
    take: 400,
  });
  // A title that names the words lifts all of that file's passages a little.
  const titleBoost = (fileId: string) => {
    const f = byId.get(fileId);
    return f ? words.filter((w) => `${f.title} ${f.fileName}`.toLowerCase().includes(w)).length * 5 : 0;
  };
  const ranked = passages
    .map((p) => ({ p, score: scorePassage(p.text, words) + titleBoost(p.fileId) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return ranked.map(({ p }) => {
    const f = byId.get(p.fileId)!;
    return { fileId: f.id, title: f.title, fileName: f.fileName, position: p.position, snippet: snippetAround(p.text, words) };
  });
}

/** Files whose title matches, for "what's in the library about X" when no passage does. */
export async function libraryTitles(workspaceId: string, allowAdmins: boolean, limit = 40) {
  return prisma.libraryFile.findMany({
    where: { workspaceId, status: { in: ["ready", "review"] }, ...audienceWhere(allowAdmins) },
    select: { id: true, title: true, fileName: true, kind: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
}

/** A run of a file's passages from `from`, up to about `chars` characters. */
export async function readLibraryPassages(workspaceId: string, fileId: string, allowAdmins: boolean, from = 0, chars = 8000) {
  const f = await prisma.libraryFile.findFirst({
    where: { id: fileId, workspaceId, ...audienceWhere(allowAdmins) },
    select: { id: true, title: true, fileName: true, status: true, statusDetail: true },
  });
  if (!f) return null;
  const rows = await prisma.libraryPassage.findMany({ where: { fileId, position: { gte: from } }, select: { position: true, text: true }, orderBy: { position: "asc" }, take: 12 });
  const total = await prisma.libraryPassage.count({ where: { fileId } });
  const parts: string[] = [];
  let used = 0;
  let last = from - 1;
  for (const r of rows) {
    if (used && used + r.text.length > chars) break;
    parts.push(r.text);
    used += r.text.length;
    last = r.position;
  }
  return { file: f, text: parts.join("\n\n"), from, to: last, total };
}

/** Count a file as used by Dispatch. Best-effort: never in the way of an answer. */
export async function noteCited(fileIds: string[]): Promise<void> {
  const ids = [...new Set(fileIds)];
  if (!ids.length) return;
  try {
    // Raw, so "Updated" in Settings keeps meaning when the file changed, not when it was read.
    await prisma.$executeRaw`UPDATE "LibraryFile" SET "citedCount" = "citedCount" + 1, "lastCitedAt" = NOW() WHERE "id" = ANY(${ids})`;
  } catch {
    /* counting is a nicety */
  }
}
