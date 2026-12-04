/**
 * Releases from the Plan's Timeline, for the client and the team alike (CLAUDE.md §178, §179,
 * §214). Big Wedge plan their own releases, so the client can add one, rename it, renumber it,
 * move its dates and hide it, from the same form the team uses. The team's own Plan writes
 * through here too (`/api/clients/[slug]/wiki/board/releases`), so the two can't disagree.
 *
 * The Board's write posture (src/server/wiki-board-access.ts resolves the writer): a release is
 * scoped to the writer's client in the WHERE, so another client's release is a 404; a client's
 * write runs inside the board's per-wiki lock and pays into a quota. Deleting a release, its
 * document link and its project stay the team's (/api/releases/[id]). A Forge re-import never
 * touches dates or names, so what the client sets here stays.
 *
 * **One Version field.** A client who numbers releases by the changelog (§162) sees the changelog
 * number, so the Version they type is the changelog version; anyone else's is the release's own.
 * The other number is never touched.
 */

import { dispatchNotification } from "@/server/notifications";
import { BoardError, isClientWriter, withBoardLock, type BoardWriter } from "@/server/wiki-board";
import { consumeBoardQuota } from "@/server/wiki-board-limit";
import { changelogLabel, releaseLabel, versionKey } from "@/lib/tasks/releases";

export interface ReleaseDatesInput {
  /** YYYY-MM-DD, or null to clear. Absent leaves it as it is. */
  startDate?: string | null;
  endDate?: string | null;
  /** Hide it from the Timeline (true) or put it back (false). Its cards stay on the Board. */
  hidden?: boolean;
  /** The version it's shown as (see the header). Absent leaves it as it is. */
  version?: string;
  /** Its name ("Q4: Refinement Session"), or null to clear. */
  name?: string | null;
}

export interface ReleaseCreateInput {
  version: string;
  name?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}

function dayValue(day: string | null): Date | null {
  return day ? new Date(`${day}T00:00:00.000Z`) : null;
}

function dayOf(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function shortDay(d: Date | null): string {
  return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "no date";
}

/** The columns a typed Version writes: the changelog number, or the release's own (see header). */
function versionColumns(typed: string, useChangelog: boolean): { version?: string; changelogVersion?: string } {
  const v = typed.trim();
  return useChangelog ? { changelogVersion: versionKey(v) } : { version: v };
}

export async function updateReleaseDatesForBoard(
  writer: BoardWriter,
  releaseId: string,
  input: ReleaseDatesInput,
): Promise<{ id: string; startDate: string | null; endDate: string | null; hidden: boolean }> {
  const { before, after } = await withBoardLock(writer, async (tx) => {
    const before = await tx.clientRelease.findFirst({
      where: { id: releaseId, clientId: writer.clientId },
      select: {
        id: true,
        workspaceId: true,
        version: true,
        name: true,
        changelogVersion: true,
        startDate: true,
        endDate: true,
        timelineHiddenAt: true,
        client: { select: { slug: true, releasesUseChangelog: true } },
      },
    });
    if (!before) throw new BoardError("Not found", 404);
    const startDate = input.startDate !== undefined ? dayValue(input.startDate) : before.startDate;
    const endDate = input.endDate !== undefined ? dayValue(input.endDate) : before.endDate;
    // Checked against the dates it will have, so moving only the end can't put it before the start.
    if (startDate && endDate && endDate < startDate) throw new BoardError("The end date is before the start.", 400);
    if (input.version !== undefined && !input.version.trim()) throw new BoardError("Give the release a version.", 400);
    if (isClientWriter(writer)) await consumeBoardQuota(tx, writer.wikiId, "keyDate");
    const timelineHiddenAt =
      input.hidden === undefined ? before.timelineHiddenAt : input.hidden ? (before.timelineHiddenAt ?? new Date()) : null;
    const after = await tx.clientRelease.update({
      where: { id: before.id },
      data: {
        startDate,
        endDate,
        timelineHiddenAt,
        ...(input.version !== undefined ? versionColumns(input.version, before.client.releasesUseChangelog) : {}),
        ...(input.name !== undefined ? { name: input.name?.trim() || null } : {}),
      },
      select: { id: true, version: true, name: true, changelogVersion: true, startDate: true, endDate: true, timelineHiddenAt: true },
    });
    return { before, after };
  });

  const label = releaseLabel(before);
  const client = isClientWriter(writer);
  const notify = (title: string, body: string | undefined, kind: string) =>
    dispatchNotification({
      event: "tasks.client_request",
      workspaceId: before.workspaceId,
      target: { kind: "clientTeam" },
      clientId: writer.clientId,
      title,
      body,
      actionUrl: `/app/portal/${before.client.slug}/wiki#board`,
      groupKey: `tasks.client_release_${kind}:${before.id}`,
    });
  const renamed = releaseLabel({ ...after, client: before.client });
  if (client && renamed !== label) notify(`${writer.name} renamed ${label} to ${renamed}`, undefined, "renamed");
  const hiddenChanged = Boolean(before.timelineHiddenAt) !== Boolean(after.timelineHiddenAt);
  if (hiddenChanged && client) {
    notify(
      after.timelineHiddenAt ? `${writer.name} hid ${label} from the timeline` : `${writer.name} put ${label} back on the timeline`,
      after.timelineHiddenAt ? "Its cards are still on the Board. Tick Show hidden on the Timeline to see it." : undefined,
      "hidden",
    );
  }
  const moved = dayOf(before.startDate) !== dayOf(after.startDate) || dayOf(before.endDate) !== dayOf(after.endDate);
  if (moved && client) {
    // The team plans around these dates, so a client's move is worth a ping. Grouped per release.
    notify(
      `${writer.name} moved the dates of ${label}`,
      `Was ${shortDay(before.startDate)} – ${shortDay(before.endDate)}, now ${shortDay(after.startDate)} – ${shortDay(after.endDate)}.`,
      "dates",
    );
  }
  return { id: after.id, startDate: dayOf(after.startDate), endDate: dayOf(after.endDate), hidden: Boolean(after.timelineHiddenAt) };
}

/**
 * Add a release from the Plan (§214). Typed with a version that already exists, it joins that
 * version's row on the Timeline as one more part of it (Wedge's v2.0.4 has four).
 */
export async function createReleaseForBoard(writer: BoardWriter, input: ReleaseCreateInput): Promise<{ id: string; label: string }> {
  const version = input.version.trim();
  if (!version) throw new BoardError("Give the release a version.", 400);
  const startDate = dayValue(input.startDate ?? null);
  const endDate = dayValue(input.endDate ?? null);
  if (startDate && endDate && endDate < startDate) throw new BoardError("The end date is before the start.", 400);
  const made = await withBoardLock(writer, async (tx) => {
    const client = await tx.workspaceClient.findUnique({
      where: { id: writer.clientId },
      select: { workspaceId: true, slug: true, releasesUseChangelog: true },
    });
    if (!client) throw new BoardError("Not found", 404);
    if (isClientWriter(writer)) await consumeBoardQuota(tx, writer.wikiId, "edit");
    const top = await tx.clientRelease.findFirst({ where: { clientId: writer.clientId }, orderBy: { orderKey: "desc" }, select: { orderKey: true } });
    const key = versionKey(version);
    const row = await tx.clientRelease.create({
      data: {
        workspaceId: client.workspaceId,
        clientId: writer.clientId,
        // Numbered by the changelog: the changelog number, with the release's own to match.
        version: client.releasesUseChangelog ? changelogLabel(key) : version,
        changelogVersion: client.releasesUseChangelog ? key : null,
        name: input.name?.trim() || null,
        startDate,
        endDate,
        orderKey: (top?.orderKey ?? 0) + 1,
      },
      select: { id: true, version: true, name: true, changelogVersion: true },
    });
    return { row, client };
  });
  const label = releaseLabel({ ...made.row, client: made.client });
  if (isClientWriter(writer)) {
    dispatchNotification({
      event: "tasks.client_request",
      workspaceId: made.client.workspaceId,
      target: { kind: "clientTeam" },
      clientId: writer.clientId,
      title: `${writer.name} added ${label} to the plan`,
      body: endDate ? `${shortDay(startDate)} – ${shortDay(endDate)}.` : undefined,
      actionUrl: `/app/portal/${made.client.slug}/wiki#board`,
      groupKey: `tasks.client_release_added:${made.row.id}`,
    });
  }
  return { id: made.row.id, label };
}
