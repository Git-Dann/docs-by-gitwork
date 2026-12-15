/**
 * Drive in the knowledge layer (§373): the text files in each client's Drive folder, read with
 * the wiki's Drive reader only while the wiki's Drive section is on (the rule is in
 * drive-rules.ts). One source per file (`<clientId>:<fileId>`), re-read only when its
 * `modifiedTime` changes, at most DRIVE_FILES_PER_RUN files a run per workspace, and a client's
 * folder listed at most once an hour. A file gone from the folder loses its passages.
 */

import type { drive_v3 } from "googleapis";
import { prisma } from "@/lib/prisma";
import { driveFolderIdFromUrl, FOLDER_MIME, isScreenshotName } from "@/lib/client-drive";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import { DriveReadError, folderPath, readRoot, walkFolders } from "@/server/client-drive";
import { readerDrive } from "@/server/wiki-drive";
import type { KnowledgeSource } from "@/server/knowledge/sources";
import { applySources, indexedFacts, indexedOwners, removeOwned, removeSources } from "@/server/knowledge/store";
import { driveCandidates, driveSourceId, driveTextPlan, driveTitle } from "@/server/knowledge/drive-rules";

/** Files read (exported or downloaded) per workspace per run. */
export const DRIVE_FILES_PER_RUN = 30;
/** A folder listed more often than this gains nothing: Drive files change slowly. */
export const DRIVE_EVERY_MS = 60 * 60_000;
/** Files listed per client folder; past this the folder is indexed in part and nothing is removed. */
export const DRIVE_MAX_FILES = 600;
const PARENTS_PER_QUERY = 40;

const cursorName = (workspaceId: string, clientId: string) => `knowledge-drive:${workspaceId}:${clientId}`;

export interface DriveIndexReport {
  folders: number;
  read: number;
  indexed: number;
  removed: number;
}

type Drive = drive_v3.Drive;

/** Index every eligible client folder of one workspace, within the run's budget. */
export async function indexDrive(workspaceId: string, now: Date = new Date()): Promise<DriveIndexReport> {
  const report: DriveIndexReport = { folders: 0, read: 0, indexed: 0, removed: 0 };
  const wikis = await prisma.clientWiki.findMany({
    where: { client: { workspaceId } },
    select: { id: true, clientId: true, driveEnabled: true, driveReaderUserId: true, client: { select: { googleDriveFolderUrl: true, status: true } } },
  });
  const wikiOf = new Map(wikis.map((w) => [w.clientId, w]));
  const candidates = driveCandidates(
    wikis.map((w) => ({ clientId: w.clientId, driveEnabled: w.driveEnabled, driveReaderUserId: w.driveReaderUserId, rootId: driveFolderIdFromUrl(w.client.googleDriveFolderUrl) })),
  );

  // The reader must still be on the team and still connected: checked in the database, no Drive call.
  const ready: Array<{ clientId: string; rootId: string; drive: Drive }> = [];
  for (const c of candidates) {
    const reader = await readerDrive({ wikiId: wikiOf.get(c.clientId)!.id, rootId: c.rootId, readerUserId: c.readerUserId, workspaceId });
    if (reader) ready.push({ clientId: c.clientId, rootId: c.rootId, drive: reader.drive as unknown as Drive });
  }

  // Section off, reader gone, folder changed: those passages go.
  const current = new Set(ready.map((r) => `${r.clientId}:${r.rootId}`));
  for (const owner of await indexedOwners(workspaceId, "drive", "rootId")) {
    if (!current.has(`${owner.clientId}:${owner.fact ?? ""}`)) report.removed += (await removeOwned(workspaceId, "drive", owner.clientId, "rootId", owner.fact)) > 0 ? 1 : 0;
  }

  const markers = await readSystemMarkers(ready.map((r) => cursorName(workspaceId, r.clientId)));
  const due = ready
    .filter((r) => wikiOf.get(r.clientId)?.client.status !== "ARCHIVED")
    .filter((r) => {
      const last = markers[cursorName(workspaceId, r.clientId)];
      return !last || now.getTime() - last.getTime() >= DRIVE_EVERY_MS;
    })
    .sort((a, b) => (markers[cursorName(workspaceId, a.clientId)]?.getTime() ?? 0) - (markers[cursorName(workspaceId, b.clientId)]?.getTime() ?? 0));

  let budget = DRIVE_FILES_PER_RUN;
  for (const folder of due) {
    if (budget <= 0) break;
    try {
      const r = await indexFolder(workspaceId, folder, budget, now);
      report.folders += 1;
      report.read += r.read;
      report.indexed += r.indexed;
      report.removed += r.removed;
      budget -= r.read;
      if (r.done) await markSystem(cursorName(workspaceId, folder.clientId), now);
    } catch (err) {
      // The reader can't open the folder any more: the client can't see it either, so it goes.
      if (err instanceof DriveReadError && err.state === "no_access") {
        report.removed += (await removeOwned(workspaceId, "drive", folder.clientId, "rootId", folder.rootId)) > 0 ? 1 : 0;
        await markSystem(cursorName(workspaceId, folder.clientId), now);
      } else {
        console.warn(`[knowledge] Drive not read for client ${folder.clientId}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  return report;
}

interface Listed {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  path: string | null;
  plan: NonNullable<ReturnType<typeof driveTextPlan>>;
}

async function indexFolder(
  workspaceId: string,
  folder: { clientId: string; rootId: string; drive: Drive },
  budget: number,
  now: Date,
): Promise<{ read: number; indexed: number; removed: number; done: boolean }> {
  const { drive, clientId, rootId } = folder;
  const root = await readRoot(drive, rootId);
  if (!root) throw new DriveReadError("no_access");
  // The same walk the wiki's recent views make: screenshot folders left out.
  const { folders } = await walkFolders(drive, root, isScreenshotName);
  const listed: Listed[] = [];
  let truncated = false;
  const ids = [...folders.keys()];
  outer: for (let i = 0; i < ids.length; i += PARENTS_PER_QUERY) {
    const parents = ids.slice(i, i + PARENTS_PER_QUERY).map((id) => `'${id}' in parents`).join(" or ");
    let pageToken: string | undefined;
    do {
      const res = await drive.files.list({
        q: `(${parents}) and trashed = false and mimeType != '${FOLDER_MIME}'`,
        fields: "nextPageToken,files(id,name,mimeType,modifiedTime,size,parents)",
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        corpora: "allDrives",
      });
      for (const f of res.data.files ?? []) {
        if (!f.id || !f.name || !f.modifiedTime) continue;
        const plan = driveTextPlan(f.mimeType, f.name, f.size ? Number(f.size) : null);
        if (!plan) continue;
        if (listed.length >= DRIVE_MAX_FILES) {
          truncated = true;
          break outer;
        }
        const parent = (f.parents ?? []).find((p) => folders.has(p));
        listed.push({ id: f.id, name: f.name, mimeType: f.mimeType ?? "", modifiedTime: f.modifiedTime, path: folderPath(folders, parent), plan });
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
  }

  const known = await indexedFacts(workspaceId, "drive", clientId, "modifiedTime");
  let removed = 0;
  if (!truncated) {
    const present = new Set(listed.map((f) => driveSourceId(clientId, f.id)));
    const gone = [...known.keys()].filter((id) => !present.has(id));
    if (gone.length) removed += await removeSources(workspaceId, "drive", gone);
  }

  const changed = listed
    .filter((f) => known.get(driveSourceId(clientId, f.id)) !== f.modifiedTime)
    .sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  const sources: KnowledgeSource[] = [];
  let read = 0;
  for (const f of changed.slice(0, budget)) {
    read += 1;
    const text = await fileText(drive, f).catch(() => null);
    if (text === null) continue;
    sources.push({
      sourceId: driveSourceId(clientId, f.id),
      clientId,
      title: driveTitle(f.path, f.name),
      sourceDate: new Date(f.modifiedTime),
      updatedAt: now,
      text: text.trim() || null,
      meta: { rootId, fileId: f.id, modifiedTime: f.modifiedTime, mimeType: f.mimeType },
    });
  }
  const r = await applySources(workspaceId, "drive", sources);
  return { read, indexed: r.indexed, removed: removed + r.removed, done: changed.length <= budget };
}

async function fileText(drive: Drive, f: Listed): Promise<string> {
  const res =
    f.plan.how === "export"
      ? await drive.files.export({ fileId: f.id, mimeType: f.plan.mime }, { responseType: "text" })
      : await drive.files.get({ fileId: f.id, alt: "media", supportsAllDrives: true }, { responseType: "text" });
  return String(res.data ?? "");
}
