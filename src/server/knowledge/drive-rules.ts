/**
 * Drive in the knowledge layer (§373): the pure rules. Which clients' folders may be indexed and
 * which files are read as text. The reader is src/server/knowledge/drive.ts.
 *
 * THE RULE. Indexing has no asker, so it can't read Drive as the person asking the way
 * `search_drive` does. A client's folder is indexed only while its wiki's Drive section is on
 * (§85): that section already reads the folder with ONE named teammate's Google sign-in (the
 * wiki's Drive reader, who switched it on) and serves its files, contents included, to the client
 * and to anyone at the business holding the wiki link. The index reads with exactly that reader,
 * only that folder and the sub-folders the wiki's own walk reaches, so it makes nothing reachable
 * that wasn't already. Section off, reader gone or disconnected, folder changed or unreachable:
 * the passages go.
 */

import { downloadableAsText } from "@/lib/dispatch/drive-guide";
import { isScreenshotName } from "@/lib/client-drive";

/** Google's own formats, exported as text: the same three `read_drive_file` reads. */
export const DRIVE_TEXT_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

/** An uploaded text file bigger than this isn't read (a Google file is cut by chunkText instead). */
export const DRIVE_TEXT_MAX_BYTES = 1_000_000;

export type DriveTextPlan = { how: "export"; mime: string } | { how: "download" } | null;

/** How a file is read as text, or null when it isn't: Docs, Sheets, Slides, plain text and Markdown. */
export function driveTextPlan(mimeType: string | null | undefined, name: string | null | undefined, size: number | null | undefined): DriveTextPlan {
  if (isScreenshotName(name)) return null;
  const mime = mimeType ?? "";
  if (DRIVE_TEXT_EXPORTS[mime]) return { how: "export", mime: DRIVE_TEXT_EXPORTS[mime] };
  if (mime.startsWith("application/vnd.google-apps.")) return null;
  if (!downloadableAsText(mime, name)) return null;
  if (size == null || size > DRIVE_TEXT_MAX_BYTES) return null;
  return { how: "download" };
}

export interface DriveWikiRow {
  clientId: string;
  driveEnabled: boolean;
  driveReaderUserId: string | null;
  rootId: string | null;
}

/** The clients whose folder may be indexed (before the reader's own sign-in is checked). */
export function driveCandidates(rows: DriveWikiRow[]): Array<{ clientId: string; rootId: string; readerUserId: string }> {
  return rows
    .filter((r) => r.driveEnabled && r.rootId && r.driveReaderUserId)
    .map((r) => ({ clientId: r.clientId, rootId: r.rootId!, readerUserId: r.driveReaderUserId! }));
}

/** A Drive file's stable source id: per client, since one file can sit in two clients' folders. */
export function driveSourceId(clientId: string, fileId: string): string {
  return `${clientId}:${fileId}`;
}

/** "Designs / Round 2 / Brief": where a file sits under the client folder, then its name. */
export function driveTitle(path: string | null, name: string): string {
  return path ? `${path} / ${name}` : name;
}
