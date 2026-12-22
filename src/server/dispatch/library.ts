/**
 * Dispatch's library (§245): store, read, find. Super Admins manage it in Dispatch → Library
 * (/app/dispatch/library, §371); Dispatch reads it through library_search / library_read, for Admins (or for everyone,
 * file by file).
 *
 * ⚠️ `LibraryFile.file` holds the upload itself (up to 20 MB) and `text` up to 2M characters.
 * Lists select fields by name and never include either (the avatar-blob rule).
 */

import { Prisma } from "@prisma/client";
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
  asPriority,
  weighScore,
  type LibraryAudience,
  type LibraryKind,
  type LibraryPriority,
  type LibraryStatus,
} from "@/lib/dispatch/library";
import { htmlToText, linkName, WEB_REFRESH_DAYS } from "@/lib/dispatch/web-page";
import { readLibraryFile } from "./library-read";
import { fetchSource, SourceFetchError } from "./library-web";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";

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
  /** A source of truth added as a link (§303): its address, and when it was last fetched. */
  sourceUrl: string | null;
  fetchedAt: string | null;
  /** The client it's tied to, if any (§303). */
  client: { id: string; name: string } | null;
  priority: LibraryPriority;
  /** A group it's kept in (§305), or null. */
  group: string | null;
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
  sourceUrl: true,
  fetchedAt: true,
  clientId: true,
  priority: true,
  group: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.LibraryFileSelect;

type RowFields = {
  id: string; title: string; fileName: string; kind: string; sizeBytes: number; charCount: number; status: string;
  statusDetail: string | null; audience: string; version: number; citedCount: number; lastCitedAt: Date | null;
  uploadedById: string | null; sourceUrl: string | null; fetchedAt: Date | null; clientId: string | null; priority: string; group: string | null; createdAt: Date; updatedAt: Date;
};

type Names = { users: Map<string, string>; clients: Map<string, string> };

function toRow(r: RowFields, names: Names): LibraryRow {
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
    uploadedBy: r.uploadedById ? (names.users.get(r.uploadedById) ?? null) : null,
    sourceUrl: r.sourceUrl,
    fetchedAt: r.fetchedAt?.toISOString() ?? null,
    client: r.clientId ? { id: r.clientId, name: names.clients.get(r.clientId) ?? "A client" } : null,
    priority: asPriority(r.priority),
    group: r.group,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const uniq = (ids: (string | null)[]) => [...new Set(ids.filter((i): i is string => !!i))];

async function namesFor(rows: { uploadedById: string | null; clientId: string | null }[]): Promise<Names> {
  const userIds = uniq(rows.map((r) => r.uploadedById));
  const clientIds = uniq(rows.map((r) => r.clientId));
  const [users, clients] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : [],
    clientIds.length ? prisma.workspaceClient.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
  ]);
  return { users: new Map(users.map((u) => [u.id, u.name || u.email])), clients: new Map(clients.map((c) => [c.id, c.name])) };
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
  const names = await namesFor(rows);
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
  return toRow(r, await namesFor([r]));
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
          where: { workspaceId: input.workspaceId, sourceUrl: null, fileName: { equals: fileName, mode: "insensitive" } },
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

/**
 * Read a file again from what was uploaded (after a key is added, or the reader improves). A link
 * is fetched again first (§303), so "Read again" on a source of truth means "get the latest".
 */
export async function rereadLibraryFile(workspaceId: string, id: string): Promise<LibraryRow | null> {
  const exists = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { id: true, sourceUrl: true } });
  if (!exists) return null;
  if (exists.sourceUrl) {
    await refreshLink(workspaceId, id, { force: true });
    return getLibraryRow(workspaceId, id);
  }
  await prisma.libraryFile.update({ where: { id }, data: { status: "processing", statusDetail: null } });
  await processFile(workspaceId, id);
  return getLibraryRow(workspaceId, id);
}

// ─── Links: sources of truth (§303) ──────────────────────────────────────────

/** `refused` carries the reason it couldn't be added, in a sentence for the person. */
export type LinkOutcome = { kind: "saved"; file: LibraryRow; again: boolean } | { kind: "refused"; reason: string };

/**
 * Add a link as a source of truth: fetch it (SSRF-guarded), read it like an upload, and keep it.
 * The same address again fetches the one already there rather than adding a second copy.
 */
export async function addLinkToLibrary(input: {
  workspaceId: string;
  userId: string;
  url: string;
  title?: string;
  audience: LibraryAudience;
  clientId?: string | null;
  group?: string | null;
}): Promise<LinkOutcome> {
  let clientId: string | null;
  try {
    clientId = await checkClient(input.workspaceId, input.clientId);
  } catch (err) {
    return { kind: "refused", reason: err instanceof Error ? err.message : "That client can't be used." };
  }
  let got;
  try {
    got = await fetchSource(input.url);
  } catch (err) {
    if (err instanceof SourceFetchError) return { kind: "refused", reason: err.message };
    throw err;
  }
  const existing = await prisma.libraryFile.findFirst({ where: { workspaceId: input.workspaceId, sourceUrl: got.url }, select: { id: true } });
  const title = input.title?.trim().slice(0, 200) || got.title || linkName(got.url);
  const content = {
    fileName: linkName(got.url),
    kind: got.kind,
    mimeType: got.mime,
    sizeBytes: got.bytes.length,
    file: new Uint8Array(got.bytes),
    status: "processing",
    statusDetail: null,
    fetchedAt: new Date(),
  };
  const id = existing
    ? (
        await prisma.libraryFile.update({
          where: { id: existing.id },
          data: { ...content, version: { increment: 1 }, ...(input.title?.trim() ? { title } : {}), ...(input.clientId !== undefined ? { clientId } : {}), ...(input.group !== undefined ? { group: tidyGroup(input.group) } : {}) },
          select: { id: true },
        })
      ).id
    : (
        await prisma.libraryFile.create({
          data: { ...content, workspaceId: input.workspaceId, title, audience: input.audience, sourceUrl: got.url, clientId, group: tidyGroup(input.group), uploadedById: input.userId },
          select: { id: true },
        })
      ).id;
  await processFile(input.workspaceId, id);
  const row = await getLibraryRow(input.workspaceId, id);
  if (!row) return { kind: "refused", reason: "It was saved, then couldn't be found." };
  return { kind: "saved", file: row, again: !!existing };
}

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

/**
 * Fetch a link again. Unchanged: only the fetch date moves. Changed: the new copy is read and the
 * version goes up. Couldn't be fetched: the last good copy stays in use, marked "needs a look"
 * with why, so a site that's briefly down never empties a source Dispatch relies on.
 */
export async function refreshLink(workspaceId: string, id: string, opts: { force?: boolean } = {}): Promise<"same" | "changed" | "failed" | "missing"> {
  const f = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { sourceUrl: true, file: true, kind: true, text: true, status: true, fetchedAt: true } });
  if (!f?.sourceUrl) return "missing";
  try {
    const got = await fetchSource(f.sourceUrl);
    // A web page is the same when its readable text is: its HTML differs on every request
    // (nonces, timestamps), which would otherwise count as a new version weekly.
    const same = got.kind === "web" && f.kind === "web" ? tidyText(htmlToText(got.bytes.toString("utf8"))).text === (f.text ?? "") : Buffer.from(f.file).equals(got.bytes);
    if (same && !opts.force && f.status !== "failed" && f.status !== "review") {
      // Raw, so "Updated" keeps meaning when the page changed, not when it was checked.
      await prisma.$executeRaw`UPDATE "LibraryFile" SET "fetchedAt" = NOW() WHERE "id" = ${id}`;
      return "same";
    }
    await prisma.libraryFile.update({
      where: { id },
      data: {
        kind: got.kind,
        mimeType: got.mime,
        sizeBytes: got.bytes.length,
        file: new Uint8Array(got.bytes),
        status: "processing",
        statusDetail: null,
        fetchedAt: new Date(),
        ...(same ? {} : { version: { increment: 1 } }),
      },
    });
    await processFile(workspaceId, id);
    return same ? "same" : "changed";
  } catch (err) {
    const why = err instanceof Error ? err.message : "It couldn't be fetched.";
    const kept = f.fetchedAt ? ` Dispatch is still reading the copy from ${day(f.fetchedAt)}.` : "";
    // "updatedAt" marks the failed attempt (§430), so the weekly refresh waits a week before
    // trying this link again instead of retrying it first on every run. "fetchedAt" stays the
    // date of the last good copy: the list shows it and the message above quotes it.
    await prisma.$executeRaw`UPDATE "LibraryFile" SET "status" = ${f.fetchedAt ? "review" : "failed"}, "statusDetail" = ${`Couldn't fetch it on ${day(new Date())}: ${why}${kept}`.slice(0, 300)}, "updatedAt" = NOW() WHERE "id" = ${id}`;
    return "failed";
  }
}

/**
 * The weekly refresh (cron, §303): links whose copy is over WEB_REFRESH_DAYS old, oldest first,
 * at most `limit` a run, across every workspace. One at a time, so no site gets a burst.
 */
export async function refreshStaleLinks(limit = 25): Promise<{ checked: number; changed: number; failed: number }> {
  const before = new Date(Date.now() - WEB_REFRESH_DAYS * 24 * 60 * 60 * 1000);
  // A suspended business's links wait until it is lifted (§368). LibraryFile has no workspace
  // relation to nest ACTIVE_WORKSPACE under, so the suspended ids are left out instead.
  const suspended = await prisma.workspace.findMany({
    where: { NOT: ACTIVE_WORKSPACE },
    select: { id: true },
  });
  const due = await prisma.libraryFile.findMany({
    where: {
      sourceUrl: { not: null },
      OR: [{ fetchedAt: null }, { fetchedAt: { lt: before } }],
      // A link that failed this week waits its week (§430). A failure never moves fetchedAt,
      // so without this 25 dead links sorted first and every run retried only them.
      NOT: { status: { in: ["failed", "review"] }, updatedAt: { gte: before } },
      ...(suspended.length ? { workspaceId: { notIn: suspended.map((w) => w.id) } } : {}),
    },
    select: { id: true, workspaceId: true },
    orderBy: { fetchedAt: "asc" },
    take: limit,
  });
  let changed = 0;
  let failed = 0;
  for (const d of due) {
    const r = await refreshLink(d.workspaceId, d.id);
    if (r === "changed") changed++;
    if (r === "failed") failed++;
  }
  return { checked: due.length, changed, failed };
}

export class LibraryClientError extends Error {
  readonly status = 400;
}

/** The client a source is tied to must be one of this workspace's. Null unties it. */
async function checkClient(workspaceId: string, clientId: string | null | undefined): Promise<string | null> {
  if (!clientId) return null;
  const c = await prisma.workspaceClient.findFirst({ where: { id: clientId, workspaceId }, select: { id: true } });
  if (!c) throw new LibraryClientError("That client isn't in this workspace.");
  return c.id;
}

/** A group name as stored: trimmed, single-spaced, at most 60 characters; empty is no group. */
export function tidyGroup(g: string | null | undefined): string | null {
  const t = (g ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return t || null;
}

export async function updateLibraryFile(
  workspaceId: string,
  id: string,
  patch: { title?: string; audience?: LibraryAudience; clientId?: string | null; priority?: LibraryPriority; group?: string | null },
): Promise<LibraryRow | null> {
  const exists = await prisma.libraryFile.findFirst({ where: { id, workspaceId }, select: { id: true } });
  if (!exists) return null;
  const clientId = patch.clientId === undefined ? undefined : await checkClient(workspaceId, patch.clientId);
  await prisma.libraryFile.update({
    where: { id },
    data: {
      ...(patch.title ? { title: patch.title.trim().slice(0, 200) } : {}),
      ...(patch.audience ? { audience: patch.audience } : {}),
      ...(clientId !== undefined ? { clientId } : {}),
      ...(patch.priority ? { priority: patch.priority } : {}),
      ...(patch.group !== undefined ? { group: tidyGroup(patch.group) } : {}),
    },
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

/** Who may read it, and never an excluded source (§303). */
const audienceWhere = (allowAdmins: boolean) => ({ priority: { not: "exclude" }, ...(allowAdmins ? {} : { audience: "everyone" }) });

/**
 * Who's asking, for the reads below. A file tied to a client (§303) is read only when `canOpen`
 * says this person can open that client; with no `canOpen`, never. `clientId` is the chat's
 * client, whose own sources rank first.
 */
export interface LibraryReader {
  allowAdmins: boolean;
  clientId?: string | null;
  canOpen?: (clientId: string) => Promise<boolean>;
}

async function openableClients(reader: LibraryReader, clientIds: (string | null)[]): Promise<Set<string>> {
  const ids = uniq(clientIds);
  if (!ids.length || !reader.canOpen) return new Set();
  const checks = await Promise.all(ids.map(async (id) => [id, await reader.canOpen!(id).catch(() => false)] as const));
  return new Set(checks.filter(([, ok]) => ok).map(([id]) => id));
}

async function readable<T extends { clientId: string | null }>(reader: LibraryReader, files: T[]): Promise<T[]> {
  const open = await openableClients(reader, files.map((f) => f.clientId));
  return files.filter((f) => !f.clientId || open.has(f.clientId));
}

export interface LibraryHit {
  fileId: string;
  title: string;
  fileName: string;
  position: number;
  snippet: string;
  sourceUrl: string | null;
}

/**
 * The passages that best answer a question, at most `limit`, from files this person may read.
 * Passages must hold at least one word; a passage with every word ranks first.
 */
export async function searchLibrary(workspaceId: string, query: string, reader: LibraryReader, limit = 6): Promise<LibraryHit[]> {
  const words = searchWords(query);
  if (!words.length) return [];
  const files = await readable(
    reader,
    await prisma.libraryFile.findMany({
      where: { workspaceId, status: { in: ["ready", "review"] }, ...audienceWhere(reader.allowAdmins) },
      select: { id: true, title: true, fileName: true, sourceUrl: true, clientId: true, priority: true },
    }),
  );
  if (!files.length) return [];
  const byId = new Map(files.map((f) => [f.id, f]));
  const passages = await candidatePassages(workspaceId, [...byId.keys()], words);
  // A title that names the words lifts all of that file's passages a little; so does being the
  // chat's own client's source of truth (§303).
  const titleBoost = (fileId: string) => {
    const f = byId.get(fileId);
    if (!f) return 0;
    const own = reader.clientId && f.clientId === reader.clientId ? 15 : 0;
    return own + words.filter((w) => `${f.title} ${f.fileName}`.toLowerCase().includes(w)).length * 5;
  };
  const ranked = passages
    .map((p) => {
      const base = scorePassage(p.text, words);
      return { p, score: base > 0 ? weighScore(base + titleBoost(p.fileId), asPriority(byId.get(p.fileId)?.priority)) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return ranked.map(({ p }) => {
    const f = byId.get(p.fileId)!;
    return { fileId: f.id, title: f.title, fileName: f.fileName, position: p.position, snippet: snippetAround(p.text, words), sourceUrl: f.sourceUrl };
  });
}

/** How many passages are scored in full. Enough for any question; the cut is by words matched. */
export const LIBRARY_CANDIDATES = 400;

/**
 * The passages worth scoring: those holding the most of the words, cut at LIBRARY_CANDIDATES.
 *
 * ⚠️ The cut used to come first, with no order (§357), so in a large library a passage holding
 * every word could be dropped for one holding a single common word, and the same question could
 * get different answers on different runs. Counting the words in SQL keeps the best passages and
 * makes the order stable (file, then position, for ties). `strpos` rather than LIKE, because a
 * search word may hold `%`.
 */
async function candidatePassages(workspaceId: string, fileIds: string[], words: string[]) {
  if (!fileIds.length || !words.length) return [];
  const hit = (w: string) => Prisma.sql`(strpos(lower("text"), ${w}) > 0)`;
  const anyWord = Prisma.join(words.map(hit), " OR ");
  const wordCount = Prisma.join(words.map((w) => Prisma.sql`${hit(w)}::int`), " + ");
  return prisma.$queryRaw<{ fileId: string; position: number; text: string }[]>(Prisma.sql`
    SELECT "fileId", "position", "text" FROM "LibraryPassage"
    WHERE "workspaceId" = ${workspaceId} AND "fileId" IN (${Prisma.join(fileIds)}) AND (${anyWord})
    ORDER BY (${wordCount}) DESC, "fileId" ASC, "position" ASC
    LIMIT ${LIBRARY_CANDIDATES}`);
}

/** Files whose title matches, for "what's in the library about X" when no passage does. */
export async function libraryTitles(workspaceId: string, reader: LibraryReader, limit = 40) {
  const rows = await readable(
    reader,
    await prisma.libraryFile.findMany({
      where: { workspaceId, status: { in: ["ready", "review"] }, ...audienceWhere(reader.allowAdmins) },
      select: { id: true, title: true, fileName: true, kind: true, updatedAt: true, sourceUrl: true, clientId: true, priority: true, group: true },
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
  );
  // The chat's own client's sources first.
  const rank = (r: { clientId: string | null; priority: string }) =>
    (r.priority === "pin" ? 0 : r.priority === "lower" ? 4 : 2) + (reader.clientId && r.clientId === reader.clientId ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b)).slice(0, limit);
}

/** How many sources of truth are tied to this client and ready to read (for "Draft with Dispatch", §303). */
export async function clientSourceCount(workspaceId: string, clientId: string): Promise<number> {
  return prisma.libraryFile.count({ where: { workspaceId, clientId, status: { in: ["ready", "review"] }, priority: { not: "exclude" } } });
}

/** A run of a file's passages from `from`, up to about `chars` characters. */
export async function readLibraryPassages(workspaceId: string, fileId: string, reader: LibraryReader, from = 0, chars = 8000) {
  const found = await prisma.libraryFile.findFirst({
    where: { id: fileId, workspaceId, ...audienceWhere(reader.allowAdmins) },
    select: { id: true, title: true, fileName: true, status: true, statusDetail: true, sourceUrl: true, clientId: true },
  });
  if (!found || !(await readable(reader, [found])).length) return null;
  const f = found;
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
