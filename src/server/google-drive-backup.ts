/**
 * Docs → Google Drive backup.
 *
 * Mirrors documents into a "Foundry Docs Backup" folder in the backup account's Drive as native,
 * editable Google Docs. Each document maps to exactly one Google Doc (`Document.gdriveFileId`), so
 * runs are idempotent: create when there's no backing file, update it in place otherwise.
 *
 * Conversion to a native Google Doc happens on upload: we send `text/html` media with a target
 * `mimeType` of `application/vnd.google-apps.document`, and Drive imports + converts it.
 *
 * Auth: callers pass an OAuth2 client (from `resolveWorkspaceGoogleAccount`) that carries the
 * `drive.file` scope. `drive.file` only grants access to files the app created — our folder and the
 * docs inside it — never the rest of the account's Drive.
 */

import { Readable } from "node:stream";
import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { proposalInclude, serializeProposal } from "@/server/proposals";
import { renderDocumentToHtml } from "@/server/document-to-html";
import { loadWorkspaceBrand, loadWorkspaceIdentity } from "@/server/workspace-identity";
import type { WorkspaceIdentity } from "@/lib/workspace-identity";

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;
export type DriveClient = ReturnType<typeof google.drive>;

const BACKUP_FOLDER_NAME = "Foundry Docs Backup";
const CLIENT_ARCHIVE_FOLDER_NAME = "Foundry Client Archives";

/**
 * The backup folder's name (§423): Gitwork's stays "Foundry Docs Backup", the folder it already
 * has; another business's is named after it, so it is plain whose folder it is in their Drive.
 * The name only matters when a folder is first made: an existing one is found by its id.
 */
export function backupFolderNameFor(identity: WorkspaceIdentity): string {
  return identity.isGitwork ? BACKUP_FOLDER_NAME : `${identity.companyName} Docs Backup`;
}

/** The client-archive root folder's name, the same way. */
export function clientArchiveFolderNameFor(identity: WorkspaceIdentity): string {
  return identity.isGitwork ? CLIENT_ARCHIVE_FOLDER_NAME : `${identity.companyName} Client Archives`;
}
const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * What a document's Drive copy is made from (§430). A PRESS document's content is its .docx, not
 * sections: rendering it through the section HTML produced an empty Google Doc that was then
 * stamped as backed up. Its .docx goes up instead and Drive converts it to a Google Doc. Null
 * when there is nothing to copy yet (a Press document never saved), so nothing is stamped.
 */
export function backupMedia(
  record: Parameters<typeof serializeProposal>[0],
  brand: Parameters<typeof renderDocumentToHtml>[1],
): { title: string; mimeType: string; body: () => string | Readable } | null {
  if (record.documentType === "PRESS" && (!record.pressDoc || record.pressDoc.byteLength === 0)) return null;
  // The title is worked out the same way for both, so a Press copy is named like any other.
  const { title, html } = renderDocumentToHtml(serializeProposal(record), brand);
  if (record.documentType === "PRESS" && record.pressDoc) {
    const bytes = Buffer.from(record.pressDoc);
    return { title, mimeType: DOCX_MIME, body: () => Readable.from([bytes]) };
  }
  return { title, mimeType: "text/html", body: () => html };
}

/** Build a Drive v3 client from an authenticated OAuth2 client. */
export function driveFor(client: OAuth2Client): DriveClient {
  return google.drive({ version: "v3", auth: client });
}

function isNotFound(err: unknown): boolean {
  const e = err as { code?: number; response?: { status?: number } };
  return e?.code === 404 || e?.response?.status === 404;
}

/**
 * Return the id of the backup folder, creating it (and caching the id on the workspace) if needed.
 * If the cached id points at a folder that's since been trashed/deleted, a fresh one is created.
 */
export async function ensureBackupFolder(
  drive: DriveClient,
  workspaceId: string,
  existingFolderId: string | null,
): Promise<string> {
  if (existingFolderId) {
    try {
      const res = await drive.files.get({ fileId: existingFolderId, fields: "id, trashed" });
      if (res.data.id && !res.data.trashed) return res.data.id;
    } catch (err) {
      if (!isNotFound(err)) throw err; // transient error — don't spawn a duplicate folder
    }
  }

  const created = await drive.files.create({
    requestBody: { name: backupFolderNameFor(await loadWorkspaceIdentity(workspaceId)), mimeType: FOLDER_MIME },
    fields: "id",
  });
  const folderId = created.data.id;
  if (!folderId) throw new Error("Drive did not return a folder id");

  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { docsBackupFolderId: folderId },
  });
  return folderId;
}

export interface BackupResult {
  documentId: string;
  fileId: string;
  action: "created" | "updated";
  title: string;
}

/**
 * Back up a single document. Fetches the full record, renders it to HTML, and creates or updates
 * its Google Doc. Stamps `gdriveFileId` + `gdriveBackedUpAt` on success. Returns null if the
 * document no longer exists.
 */
export async function backupDocument(
  drive: DriveClient,
  folderId: string,
  documentId: string,
): Promise<BackupResult | null> {
  const record = await prisma.document.findUnique({
    where: { id: documentId },
    include: proposalInclude,
  });
  if (!record) return null;

  // The business's name and document theme in the copy (§423); Gitwork's HTML is unchanged.
  const { identity, docTheme } = await loadWorkspaceBrand(record.workspaceId);
  const media = backupMedia(record, { identity, theme: docTheme });
  if (!media) {
    console.info(`[docs-gdrive-backup] ${documentId} is a Press document with no file yet; nothing to back up`);
    return null;
  }
  const { title } = media;

  // Update the existing Doc in place when we have one. If Drive says it's gone (404 — deleted by
  // hand), fall through and recreate.
  if (record.gdriveFileId) {
    try {
      const res = await drive.files.update({
        fileId: record.gdriveFileId,
        requestBody: { name: title },
        media: { mimeType: media.mimeType, body: media.body() },
        fields: "id",
      });
      const fileId = res.data.id ?? record.gdriveFileId;
      await stampBackup(documentId, fileId);
      return { documentId, fileId, action: "updated", title };
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  const res = await drive.files.create({
    requestBody: { name: title, mimeType: GOOGLE_DOC_MIME, parents: [folderId] },
    media: { mimeType: media.mimeType, body: media.body() },
    fields: "id",
  });
  const fileId = res.data.id;
  if (!fileId) throw new Error("Drive did not return a file id");

  await stampBackup(documentId, fileId);
  return { documentId, fileId, action: "created", title };
}

/**
 * Stamp the backup metadata WITHOUT touching `Document.updatedAt`.
 *
 * ⚠️ Raw SQL, and it has to be. `updatedAt` is `@updatedAt`, so Prisma bumps it on *any*
 * `document.update()` — including one that only writes backup bookkeeping. There is no Prisma
 * option to opt out, so the only way to leave it alone is to bypass the model layer.
 *
 * Two things went wrong because of that, both live:
 *
 * 1. **Every document's "last updated" became 03:00 BST, every day.** The backup cron runs at
 *    02:00 UTC and touches every document, so the whole Docs list reported the backup's timestamp
 *    instead of when anyone last edited anything. The list's most useful column was measuring the
 *    wrong thing — and it looked like a formatting bug, which it was not.
 *
 * 2. **The backup re-uploaded everything, nightly, forever.** The re-sync test is
 *    `updatedAt > gdriveBackedUpAt` (see the cron route). `gdriveBackedUpAt` was built in JS before
 *    the query and `updatedAt` stamped by Prisma when it ran, so `updatedAt` always landed a hair
 *    LATER — leaving every backed-up document permanently "changed since last backup". The check
 *    that exists to skip unchanged documents could never skip one.
 *
 * `NOW()` rather than a JS timestamp so the stamp is the database's own clock, which is what
 * `updatedAt` is compared against.
 */
async function stampBackup(documentId: string, fileId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "Document"
    SET "gdriveFileId" = ${fileId}, "gdriveBackedUpAt" = NOW()
    WHERE "id" = ${documentId}
  `;
}

/**
 * Resolve the backup account's OAuth2 client for a workspace. The backup runs against a single
 * designated account (the workspace owner) so all docs land in one place. Returns null when
 * backup is disabled, no owner token is stored, or the Google client env vars are missing.
 */
export async function resolveBackupAuth(workspace: {
  id: string;
  docsBackupEnabled: boolean;
}): Promise<{ client: OAuth2Client; ownerEmail: string | null } | null> {
  if (!workspace.docsBackupEnabled) return null;
  return resolveWorkspaceGoogleAccount(workspace.id);
}

/**
 * The Google account a workspace's Drive copies are written with: the workspace owner,
 * else the first member with Google connected. Shared by the Docs backup and the HR
 * documents copy (src/server/hr/documents-drive.ts), each of which has its own on-switch.
 *
 * ⚠️ Both lookups are limited to members of THIS workspace: the fallback used to take any
 * user's Google token in the database, so a second business's documents could have been
 * written into someone else's Drive. For Gitwork (every such user is a member) the choice
 * is unchanged.
 *
 * Another business writes with its own people's Connect Google (§273): a Super Admin's first,
 * else any member's, each only if Google granted `drive.file` (all the backup needs: Foundry
 * only touches the folder and files it creates). Only when nobody there has connected does it
 * fall back to the rule below, a token someone already holds from Gitwork's client.
 */
export async function resolveWorkspaceGoogleAccount(
  workspaceId: string,
  opts: {
    /**
     * §430: write only with the business's backup account or a Super Admin's Google, never
     * "any member with Google connected". HR copies (src/server/hr/documents-drive.ts) pass
     * this: employee files must not land in whichever colleague connected Google first.
     * Without one, the caller records the error and stops. Other callers keep the fallback.
     */
    superAdminOnly?: boolean;
  } = {},
): Promise<{ client: OAuth2Client; ownerEmail: string | null } | null> {
  const superAdminOnly = opts.superAdminOnly === true;
  // An ACTIVE member only: someone archived keeps their membership row (and their Google
  // token), but their Drive must not go on receiving the business's documents, HR files included.
  const ofThisWorkspace = { memberships: { some: { workspaceId, archivedAt: null } } };
  const gitwork = await isGitworkWorkspace(workspaceId);
  if (!gitwork) {
    const business = await businessBackupAccount(workspaceId, superAdminOnly);
    if (business) return business;
  }
  // Gitwork's owner accounts first for Gitwork, as before; another business's own Super Admin
  // first for it, never a Gitwork address (§270).
  const preferred: Prisma.UserWhereInput = gitwork
    ? { OR: [{ email: "owner@gitwork.io" }, { email: "dan@gitwork.co.uk" }], ...ofThisWorkspace }
    : { memberships: { some: { workspaceId, role: "SUPER_ADMIN", archivedAt: null } } };
  const owner = await prisma.user.findFirst({
    where: {
      googleOAuthRefreshToken: { not: null },
      ...preferred,
    },
    select: { googleOAuthRefreshToken: true, googleOAuthEmail: true },
    orderBy: { createdAt: "asc" },
  });

  // The last resort: any active member's Google. Never for superAdminOnly (§430), where the
  // only further candidate is a Super Admin of this workspace (Gitwork's owner accounts above
  // may have no token).
  const lastResort: Prisma.UserWhereInput = superAdminOnly
    ? { memberships: { some: { workspaceId, role: "SUPER_ADMIN", archivedAt: null } } }
    : ofThisWorkspace;
  const account =
    owner ??
    (await prisma.user.findFirst({
      where: { googleOAuthRefreshToken: { not: null }, ...lastResort },
      select: { googleOAuthRefreshToken: true, googleOAuthEmail: true },
      orderBy: { createdAt: "asc" },
    }));

  if (!account?.googleOAuthRefreshToken) return null;

  const { googleClientForRefreshToken } = await import("@/server/google-auth");
  const client = googleClientForRefreshToken(account.googleOAuthRefreshToken);
  if (!client) return null;

  return { client, ownerEmail: account.googleOAuthEmail };
}

/** A business's own Connect Google with `drive.file` (or `drive.readonly`, which covers it): Super Admin first. */
async function businessBackupAccount(
  workspaceId: string,
  superAdminOnly = false,
): Promise<{ client: OAuth2Client; ownerEmail: string | null } | null> {
  const { GOOGLE_SCOPES } = await import("@/server/google-business-oauth");
  const { GOOGLE_CONNECTION_SELECT, googleAuthFromRow } = await import("@/server/google-auth");
  const connected: Prisma.UserWhereInput = {
    googleBusinessRefreshToken: { not: null },
    googleBusinessScopes: { hasSome: [GOOGLE_SCOPES.driveFile, GOOGLE_SCOPES.driveRead] },
  };
  const active = { workspaceId, archivedAt: null };
  const superAdmins = { ...connected, memberships: { some: { ...active, role: "SUPER_ADMIN" as const } } };
  // §430: superAdminOnly stops at the Super Admins; any member's connection is not tried.
  for (const where of superAdminOnly ? [superAdmins] : [superAdmins, { ...connected, memberships: { some: active } }]) {
    const user = await prisma.user.findFirst({ where, select: GOOGLE_CONNECTION_SELECT, orderBy: { createdAt: "asc" } });
    if (!user) continue;
    const g = googleAuthFromRow(user, { gitwork: false, needs: ["driveFile"] });
    if (g.ok) return { client: g.client, ownerEmail: g.email };
  }
  return null;
}

/**
 * Fire-and-forget backup of a single document — used by the on-share hook so a sent doc lands in
 * Drive immediately rather than waiting for the daily cron. Self-resolves the workspace, backup
 * account, and folder; swallows every error (the cron is the reliable safety net). Never throws,
 * so callers can `void backupDocumentBestEffort(id)` without a try/catch.
 */
export async function backupDocumentBestEffort(documentId: string): Promise<void> {
  try {
    const doc = await prisma.document.findUnique({
      where: { id: documentId },
      select: {
        archivedAt: true,
        workspace: { select: { id: true, docsBackupEnabled: true, docsBackupFolderId: true } },
      },
    });
    if (!doc || doc.archivedAt || !doc.workspace) return;

    const backupAuth = await resolveBackupAuth(doc.workspace);
    if (!backupAuth) return;

    const drive = driveFor(backupAuth.client);
    const folderId = await ensureBackupFolder(drive, doc.workspace.id, doc.workspace.docsBackupFolderId);
    await backupDocument(drive, folderId, documentId);
  } catch (err) {
    console.warn(`[docs-gdrive-backup] on-share backup failed for ${documentId}: ${String(err).slice(0, 160)}`);
  }
}

/**
 * Return the id of the "Foundry Client Archives" root folder, creating + caching it on the
 * workspace (`clientArchiveFolderId`) if needed. Mirrors `ensureBackupFolder` but for the separate
 * client-archive tree. Per-client subfolders live beneath this.
 */
export async function ensureClientArchiveFolder(
  drive: DriveClient,
  workspaceId: string,
  existingFolderId: string | null,
): Promise<string> {
  if (existingFolderId) {
    try {
      const res = await drive.files.get({ fileId: existingFolderId, fields: "id, trashed" });
      if (res.data.id && !res.data.trashed) return res.data.id;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  const created = await drive.files.create({
    requestBody: { name: clientArchiveFolderNameFor(await loadWorkspaceIdentity(workspaceId)), mimeType: FOLDER_MIME },
    fields: "id",
  });
  const folderId = created.data.id;
  if (!folderId) throw new Error("Drive did not return a folder id");

  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { clientArchiveFolderId: folderId },
  });
  return folderId;
}

/** Verify a cached child-folder id is still live, else create a fresh subfolder under `parentId`. */
export async function ensureChildFolder(
  drive: DriveClient,
  parentId: string,
  name: string,
  existingFolderId: string | null,
): Promise<string> {
  if (existingFolderId) {
    try {
      const res = await drive.files.get({ fileId: existingFolderId, fields: "id, trashed" });
      if (res.data.id && !res.data.trashed) return res.data.id;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }
  return createSubfolder(drive, parentId, name);
}

/** Create a subfolder under `parentId` and return its id. */
export async function createSubfolder(
  drive: DriveClient,
  parentId: string,
  name: string,
): Promise<string> {
  const created = await drive.files.create({
    requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
    fields: "id",
  });
  const id = created.data.id;
  if (!id) throw new Error("Drive did not return a folder id");
  return id;
}

/** Upload an HTML string as a native, editable Google Doc under `folderId`. Returns the file id. */
export async function uploadHtmlAsDoc(
  drive: DriveClient,
  folderId: string,
  title: string,
  html: string,
): Promise<string> {
  const res = await drive.files.create({
    requestBody: { name: title, mimeType: GOOGLE_DOC_MIME, parents: [folderId] },
    media: { mimeType: "text/html", body: html },
    fields: "id",
  });
  const id = res.data.id;
  if (!id) throw new Error("Drive did not return a file id");
  return id;
}

/**
 * Upload a .docx as a native Google Doc under `folderId` (Drive converts it on import). Used for
 * Press documents, whose content is the file rather than sections (§430). Returns the file id.
 */
export async function uploadDocxAsDoc(
  drive: DriveClient,
  folderId: string,
  title: string,
  docx: Uint8Array,
): Promise<string> {
  const res = await drive.files.create({
    requestBody: { name: title, mimeType: GOOGLE_DOC_MIME, parents: [folderId] },
    media: { mimeType: DOCX_MIME, body: Readable.from([Buffer.from(docx)]) },
    fields: "id",
  });
  const id = res.data.id;
  if (!id) throw new Error("Drive did not return a file id");
  return id;
}

/** Upload a raw JSON string as a .json file under `folderId`. Returns the file id. */
export async function uploadJsonFile(
  drive: DriveClient,
  folderId: string,
  name: string,
  json: string,
): Promise<string> {
  const res = await drive.files.create({
    requestBody: { name, mimeType: "application/json", parents: [folderId] },
    media: { mimeType: "application/json", body: json },
    fields: "id",
  });
  const id = res.data.id;
  if (!id) throw new Error("Drive did not return a file id");
  return id;
}

/**
 * Delete every non-trashed child of `folderId` (files + subfolders the app created). Used to make
 * a re-archive a clean rewrite rather than piling up duplicate snapshots. Best-effort per child.
 */
export async function clearFolderContents(drive: DriveClient, folderId: string): Promise<void> {
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id)",
      pageSize: 100,
      pageToken,
    });
    const files = res.data.files ?? [];
    for (const f of files) {
      if (!f.id) continue;
      try {
        await drive.files.delete({ fileId: f.id });
      } catch (err) {
        if (!isNotFound(err)) throw err;
      }
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
}
