/**
 * A version on the Changelog is a release on the Plan (CLAUDE.md §214).
 *
 * The two used to be separate lists that never met: Dan added 2.0.5 to Wedge's Changelog and the
 * Plan never showed it. Now a changelog version with no release gets one, named after the entry,
 * ending on its release date. Matching is `releaseIsVersion` (src/lib/tasks/releases.ts): the
 * version a release is shown as, or the changelog version someone gave it.
 *
 * Only for a client who already plans by release (has at least one). A client who has never used
 * releases keeps a Plan without them, however long their Changelog is.
 *
 * Two callers:
 *   - adding or renumbering a changelog entry: that version, whatever its number;
 *   - opening the Plan: any version above every release the client has (`onlyNewer`), which
 *     picks up entries written before this existed, without turning a long changelog into a wall
 *     of old releases.
 * Both run under one per-client advisory lock and check again inside it, so two at once can't
 * make the same release twice.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { loggerFor } from "@/lib/logger";
import { changelogLabel, changelogVersionsWithoutRelease, versionKey } from "@/lib/tasks/releases";

const log = loggerFor("release-changelog-sync");

interface EntryLike {
  version: string;
  title: string;
  releasedAt: Date | null;
}

const RELEASE_SELECT = { version: true, name: true, changelogVersion: true, orderKey: true } as const satisfies Prisma.ClientReleaseSelect;

/** The changelog entries of a client's wiki, oldest first: the version, its title and date. */
async function changelogEntries(db: Prisma.TransactionClient | typeof prisma, clientId: string): Promise<EntryLike[]> {
  return db.clientChangelogEntry.findMany({
    where: { wiki: { clientId } },
    orderBy: [{ releasedAt: "asc" }, { createdAt: "asc" }],
    select: { version: true, title: true, releasedAt: true },
  });
}

/**
 * Make a release for each changelog version that has none. Returns how many were made. Never
 * throws: a changelog entry or a Plan must not fail to save or open because of this.
 */
export async function ensureReleasesForChangelog(
  clientId: string,
  opts: { entries?: EntryLike[]; onlyNewer: boolean },
): Promise<number> {
  try {
    // A cheap look first, outside a transaction: almost every Plan opens with nothing to do.
    const [client, releases, entries] = await Promise.all([
      prisma.workspaceClient.findUnique({ where: { id: clientId }, select: { workspaceId: true, releasesUseChangelog: true } }),
      prisma.clientRelease.findMany({ where: { clientId }, select: RELEASE_SELECT }),
      opts.entries ? Promise.resolve(opts.entries) : changelogEntries(prisma, clientId),
    ]);
    if (!client || !releases.length) return 0;
    const rows = (rs: typeof releases) => rs.map((r) => ({ ...r, client: { releasesUseChangelog: client.releasesUseChangelog } }));
    if (!changelogVersionsWithoutRelease(entries.map((e) => e.version), rows(releases), opts).length) return 0;

    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`release-changelog:${clientId}`}))`;
      const now = await tx.clientRelease.findMany({ where: { clientId }, select: RELEASE_SELECT });
      const missing = changelogVersionsWithoutRelease(entries.map((e) => e.version), rows(now), opts);
      let top = now.reduce((m, r) => Math.max(m, r.orderKey), 0);
      for (const key of missing) {
        const entry = entries.find((e) => versionKey(e.version) === key);
        top += 1;
        await tx.clientRelease.create({
          data: {
            workspaceId: client.workspaceId,
            clientId,
            version: changelogLabel(key),
            changelogVersion: key,
            name: entry?.title.trim() || null,
            // The day it went out, as the release's end: midnight UTC, as release dates are stored.
            endDate: entry?.releasedAt ? new Date(`${entry.releasedAt.toISOString().slice(0, 10)}T00:00:00.000Z`) : null,
            orderKey: top,
          },
        });
      }
      return missing.length;
    });
  } catch (err) {
    log.warn("couldn't make releases from the changelog", { clientId, err: err instanceof Error ? err.message : String(err) });
    return 0;
  }
}

/** After a changelog entry is added or renumbered: its version, by the wiki it belongs to. */
export async function ensureReleaseForChangelogEntry(wikiId: string, entry: EntryLike): Promise<void> {
  const wiki = await prisma.clientWiki.findUnique({ where: { id: wikiId }, select: { clientId: true } }).catch(() => null);
  if (wiki) await ensureReleasesForChangelog(wiki.clientId, { entries: [entry], onlyNewer: false });
}
