// Studio → the client's Google Drive (§408). "Save to Drive" sends what the Download button would
// make to the client's own Drive folder (WorkspaceClient.googleDriveFolderUrl): into a "Social"
// folder inside their Creatives folder, or a "Social" folder at the top of the client folder when
// there is no Creatives folder (an exact "Creatives" at either level beats a fuzzy one, §430).
// A missing Social folder is made.
//
// ⚠️ Always the person's OWN Google sign-in, as the Drive card reads it (client-drive.ts), never a
// workspace account: Drive's sharing decides whether they can add to the folder, and a file they
// save is theirs in Drive. Foundry's Google grant is drive.readonly + drive.file, which is enough
// to find the folders and to create a folder and files; if Drive refuses, the message says so.
//
// Rules: the `studio` permission, the caller's workspace, and access to the client. Only images and
// zips Studio itself makes, and only up to the size the Download makes.

import { Readable } from "node:stream";
import { google, type drive_v3 } from "googleapis";
import { prisma } from "@/lib/prisma";
import { canUseStudio, ForbiddenError, NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { assertClientAccess } from "@/server/client-assignments";
import { getUserGoogleAuth, googleAuthProblem } from "@/server/google-auth";
import { classifyDriveError } from "@/server/client-drive";
import { DRIVE_STATE_MESSAGE, FOLDER_MIME, driveFolderIdFromUrl } from "@/lib/client-drive";

type Drive = drive_v3.Drive;

const SHARED = { supportsAllDrives: true } as const;
const LIST = { supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: "allDrives" } as const;

/** One file, and one request, at most: under the 25MB nginx allows. */
export const MAX_DRIVE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_DRIVE_REQUEST_BYTES = 24 * 1024 * 1024;
export const MAX_DRIVE_FILES = 60;
export const SOCIAL_FOLDER = "Social";

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "application/zip"]);

export class StudioDriveError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** The Creatives folder among a client folder's folders: "Creatives" first, then anything creative. */
export function pickCreativesFolder<T extends { name: string }>(folders: readonly T[]): T | null {
  const norm = (s: string) => s.trim().toLowerCase();
  return (
    folders.find((f) => /^creatives?$/.test(norm(f.name))) ??
    folders.find((f) => /(^|\W)creatives?(\W|$)/.test(norm(f.name))) ??
    null
  );
}

/** A folder named exactly "Creatives" or "Creative" (any case): the unambiguous match. */
const isExactCreatives = (name: string) => /^creatives?$/.test(name.trim().toLowerCase());

/** The Social folder among a folder's folders. */
export function pickSocialFolder<T extends { name: string }>(folders: readonly T[]): T | null {
  return folders.find((f) => /^social$/i.test(f.name.trim())) ?? folders.find((f) => /^social(\s+media)?$/i.test(f.name.trim())) ?? null;
}

/** A file name Drive and people can read: no path separators or control characters, and not too long. */
export function cleanDriveName(name: string): string {
  const s = name
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/[\\/]+/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
  return (s || "studio-export").slice(0, 200);
}

/**
 * A value as a quoted Drive query string. Drive's `q` syntax escapes with a backslash, so the
 * backslash itself is escaped first: escaping only the quote let `\'` end the string (§430).
 */
export function driveQueryString(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

async function childFolders(drive: Drive, parentIds: string[]): Promise<{ id: string; name: string; parent: string }[]> {
  if (!parentIds.length) return [];
  const q = `(${parentIds.map((id) => `${driveQueryString(id)} in parents`).join(" or ")}) and mimeType = '${FOLDER_MIME}' and trashed = false`;
  const res = await drive.files.list({ q, fields: "files(id,name,parents)", pageSize: 1000, ...LIST });
  return (res.data.files ?? [])
    .filter((f) => f.id)
    .map((f) => ({ id: f.id as string, name: f.name ?? "", parent: (f.parents ?? []).find((p) => parentIds.includes(p)) ?? parentIds[0] }));
}

export interface SocialFolder {
  id: string;
  /** "Creatives / Social" or "Social", under the client folder. */
  path: string;
  url: string;
  created: boolean;
}

/**
 * The Social folder to save into: in the client folder's Creatives folder (looked for at the top
 * and one level down), else at the top of the client folder. Made when it isn't there.
 */
export async function findOrMakeSocialFolder(drive: Drive, rootId: string): Promise<SocialFolder> {
  const top = await childFolders(drive, [rootId]);
  // §430: an exact "Creatives" wins at either level before any fuzzy match, so a top-level
  // "Creative Brief" no longer beats "Marketing / Creatives". Order: exact at the top; else exact
  // one level down, but only when there is exactly one (two "Creatives" in different folders is
  // ambiguous, so it isn't guessed and Social is made at the top, as with no Creatives at all);
  // else the old fuzzy match, at the top and then one level down.
  let creatives: { id: string; name: string } | null = top.find((f) => isExactCreatives(f.name)) ?? null;
  let creativesPath = creatives?.name ?? null;
  if (!creatives) {
    const second = await childFolders(drive, top.map((f) => f.id).slice(0, 40));
    const exact = second.filter((f) => isExactCreatives(f.name));
    const under = (hit: { parent: string; name: string }) => `${top.find((t) => t.id === hit.parent)?.name ?? "…"} / ${hit.name}`;
    if (exact.length === 1) {
      creatives = exact[0];
      creativesPath = under(exact[0]);
    } else if (exact.length === 0) {
      const fuzzyTop = pickCreativesFolder(top);
      const fuzzySecond = fuzzyTop ? null : pickCreativesFolder(second);
      if (fuzzyTop) {
        creatives = fuzzyTop;
        creativesPath = fuzzyTop.name;
      } else if (fuzzySecond) {
        creatives = fuzzySecond;
        creativesPath = under(fuzzySecond);
      }
    }
  }
  const parentId = creatives?.id ?? rootId;
  const inParent = await childFolders(drive, [parentId]);
  const existing = pickSocialFolder(inParent);
  const path = (name: string) => (creativesPath ? `${creativesPath} / ${name}` : name);
  if (existing) return { id: existing.id, path: path(existing.name), url: `https://drive.google.com/drive/folders/${existing.id}`, created: false };
  const made = await drive.files.create({ requestBody: { name: SOCIAL_FOLDER, mimeType: FOLDER_MIME, parents: [parentId] }, fields: "id", ...SHARED });
  const id = made.data.id;
  if (!id) throw new StudioDriveError("Drive didn't make the Social folder. Try again.", 502);
  return { id, path: path(SOCIAL_FOLDER), url: `https://drive.google.com/drive/folders/${id}`, created: true };
}

/** Whether a client has a Drive folder Studio can save to (for showing the button). */
export function hasDriveFolder(folderUrl: string | null | undefined): boolean {
  return Boolean(driveFolderIdFromUrl(folderUrl?.trim() || null));
}

export interface StudioDriveFile {
  name: string;
  mime: string;
  bytes: Buffer;
}

export interface StudioDriveSaved {
  folder: SocialFolder;
  files: { id: string; name: string; url: string | null }[];
}

function driveMessage(err: unknown): string {
  const state = classifyDriveError(err);
  if (state === "no_access") return "Google wouldn't let you add to this client's Drive folder. Check you can edit it in Drive, then try again.";
  return DRIVE_STATE_MESSAGE[state] ?? "Drive didn't answer. Try again in a moment.";
}

export async function saveStudioFilesToDrive(user: EffectiveUser, clientSlug: string, files: StudioDriveFile[]): Promise<StudioDriveSaved> {
  if (!canUseStudio(user)) throw new ForbiddenError("Studio permission required");
  if (!files.length) throw new StudioDriveError("There is nothing to save.");
  if (files.length > MAX_DRIVE_FILES) throw new StudioDriveError(`At most ${MAX_DRIVE_FILES} files at a time.`);
  let total = 0;
  for (const f of files) {
    if (!ALLOWED_MIME.has(f.mime)) throw new StudioDriveError("Only the PNG, JPEG and zip files Studio makes can be saved to Drive.");
    if (f.bytes.byteLength > MAX_DRIVE_FILE_BYTES) throw new StudioDriveError(`${f.name} is over 20MB. Download it instead.`, 413);
    total += f.bytes.byteLength;
  }
  if (total > MAX_DRIVE_REQUEST_BYTES) throw new StudioDriveError("Too much in one go. Save fewer at a time.", 413);

  const client = await prisma.workspaceClient.findFirst({
    where: { workspaceId: user.workspaceId, slug: clientSlug },
    select: { id: true, googleDriveFolderUrl: true },
  });
  if (!client) throw new NotFoundError("Client not found");
  await assertClientAccess(user, client.id);
  const rootId = driveFolderIdFromUrl(client.googleDriveFolderUrl?.trim() || null);
  if (!rootId) throw new StudioDriveError("This client has no Drive folder linked. Add one in Edit client.");

  const auth = await getUserGoogleAuth({ needs: ["driveRead"] }); // reads the folders; driveRead covers drive.file too
  if (!auth.ok) throw new StudioDriveError(googleAuthProblem(auth.reason));
  const drive = google.drive({ version: "v3", auth: auth.client });

  try {
    const folder = await findOrMakeSocialFolder(drive, rootId);
    const saved: StudioDriveSaved["files"] = [];
    for (const f of files) {
      const res = await drive.files.create({
        requestBody: { name: cleanDriveName(f.name), parents: [folder.id] },
        media: { mimeType: f.mime, body: Readable.from(f.bytes) },
        fields: "id,name,webViewLink",
        ...SHARED,
      });
      saved.push({ id: res.data.id ?? "", name: res.data.name ?? f.name, url: res.data.webViewLink ?? null });
    }
    return { folder, files: saved };
  } catch (err) {
    if (err instanceof StudioDriveError) throw err;
    throw new StudioDriveError(driveMessage(err), 502);
  }
}
