import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { loggerFor } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import {
  backupDocument,
  driveFor,
  ensureBackupFolder,
  resolveBackupAuth,
} from "@/server/google-drive-backup";
import { forEachWorkspace } from "@/server/workspaces/for-each";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Hard cap on documents backed up per workspace per run so one invocation stays within maxDuration (each backup
// is one Drive HTML→Google-Doc import). Never-backed-up docs and changed docs share the batch; a
// backlog drains over subsequent daily runs, rotating so one bad doc can't block the rest.
const MAX_PER_RUN = 15;
// At most this many of a run's slots go to never-backed-up docs while changed docs are waiting,
// so a backlog (or docs that always fail) can't starve re-syncing edits. See backupWorkspace.
const NEVER_CAP = 10;
// How many recently-changed already-backed-up docs to scan for staleness per run. Prisma can't
// compare two columns in a `where`, so we pull the most-recently-updated backed-up docs and filter
// `updatedAt > gdriveBackedUpAt` in JS. Daily cadence keeps the changed-set small.
const STALE_SCAN_LIMIT = 200;

/**
 * GET /api/cron/docs-gdrive-backup  (VPS crontab: deploy/crontab)
 *
 * Mirrors documents into the backup account's Drive as native Google Docs. Idempotent: each doc
 * maps to one Google Doc (Document.gdriveFileId), created once then updated in place. Picks up
 * never-backed-up docs first, then docs changed since their last backup. Best-effort — a single
 * doc's failure is logged and doesn't abort the run.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);

    // Once per workspace that has backup switched on, each into its own backup account's Drive.
    const workspaces = await forEachWorkspace(
      { where: { docsBackupEnabled: true }, select: { docsBackupEnabled: true, docsBackupFolderId: true } },
      backupWorkspace,
    );
    if (workspaces.length === 0) return apiOk({ reason: "backup_disabled", processed: 0 });
    // One workspace (Gitwork today) keeps the response it always had; more add a per-workspace list.
    if (workspaces.length === 1) {
      const [only] = workspaces;
      return only.ok ? apiOk(only.result) : fromError(new Error(only.error));
    }
    return apiOk({ workspaces });
  } catch (error) {
    return fromError(error);
  }
}

async function backupWorkspace(workspace: { id: string; docsBackupEnabled: boolean; docsBackupFolderId: string | null }) {
  const backupAuth = await resolveBackupAuth(workspace);
  if (!backupAuth) {
    return {
      reason: workspace.docsBackupEnabled ? "no_connected_backup_account" : "backup_disabled",
      processed: 0,
    };
  }

  const drive = driveFor(backupAuth.client);
  const folderId = await ensureBackupFolder(drive, workspace.id, workspace.docsBackupFolderId);

  // 1) Never backed up, 2) changed since their last backup — but neither may starve the other.
  //
  // It used to take the 15 OLDEST never-backed-up docs, then changed ones only if room was left.
  // A doc that always fails (one Drive refuses to import, say) is never stamped, so the same 15
  // came back every night: nothing newer was ever backed up and no edit was ever re-synced.
  // Without a column to record failures (no schema change), two things stop that:
  //   - never-backed-up docs get at most NEVER_CAP of the batch, so changed docs always get a
  //     turn; unused room flows either way;
  //   - the never-backed-up window ROTATES by day through the whole backlog, so a run of docs
  //     that keep failing is passed over on the next day rather than picked forever.
  const neverWhere = { workspaceId: workspace.id, archivedAt: null, gdriveBackedUpAt: null };
  const neverCount = await prisma.document.count({ where: neverWhere });
  const neverIds = async (skip: number, take: number) =>
    take <= 0
      ? []
      : (
          await prisma.document.findMany({
            where: neverWhere,
            select: { id: true },
            // id breaks createdAt ties so skip/take pages are stable from run to run.
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            skip,
            take,
          })
        ).map((d) => d.id);
  // Today's starting point in the backlog: moves on by a batch each day, wrapping round.
  const dayIndex = Math.floor(Date.now() / 86_400_000);
  const start = neverCount > NEVER_CAP ? (dayIndex * NEVER_CAP) % neverCount : 0;
  const neverWanted = Math.min(neverCount, MAX_PER_RUN);
  const neverOrder = async (take: number) => {
    // `take` from `start`, wrapping to the front of the backlog when the window runs off the end.
    const head = await neverIds(start, Math.min(take, neverCount - start));
    return [...head, ...(await neverIds(0, take - head.length))];
  };
  const ids = await neverOrder(Math.min(neverWanted, NEVER_CAP));

  const backed = await prisma.document.findMany({
    where: { workspaceId: workspace.id, archivedAt: null, gdriveBackedUpAt: { not: null } },
    select: { id: true, updatedAt: true, gdriveBackedUpAt: true },
    orderBy: { updatedAt: "desc" },
    take: STALE_SCAN_LIMIT,
  });
  const stale = backed
    .filter((d) => d.gdriveBackedUpAt && d.updatedAt.getTime() > d.gdriveBackedUpAt.getTime())
    .slice(0, MAX_PER_RUN - ids.length)
    .map((d) => d.id);
  ids.push(...stale);

  // Few changed docs today: give the spare room back to the never-backed-up backlog.
  if (ids.length < MAX_PER_RUN && neverWanted > ids.length - stale.length) {
    const more = await neverOrder(Math.min(neverWanted, ids.length - stale.length + (MAX_PER_RUN - ids.length)));
    for (const id of more) if (!ids.includes(id)) ids.push(id);
  }

  if (ids.length === 0) {
    return { account: backupAuth.ownerEmail, folderId, processed: 0, created: 0, updated: 0 };
  }

  // Process concurrently — each backup is an independent Drive upload, so wall-time is bounded by
  // the slowest single import, not the sum.
  let created = 0;
  let updated = 0;
  const errors: string[] = [];
  const results = await Promise.allSettled(ids.map((id) => backupDocument(drive, folderId, id)));
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      if (r.value?.action === "created") created += 1;
      else if (r.value?.action === "updated") updated += 1;
    } else {
      errors.push(`${ids[i]}: ${String(r.reason).slice(0, 160)}`);
    }
  });

  if (errors.length > 0) {
    loggerFor("cron:docs-gdrive-backup").warn("some documents failed to back up", {
      count: errors.length,
      sample: errors.slice(0, 5),
    });
  }

  return {
    account: backupAuth.ownerEmail,
    folderId,
    processed: ids.length,
    created,
    updated,
    errors,
  };
}
