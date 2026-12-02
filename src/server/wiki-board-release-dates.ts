/**
 * The client moves a release's dates from their Board Timeline (CLAUDE.md §178), or hides it from
 * the Timeline to keep it clean (§179). Big Wedge plan their own releases, so a slipped one
 * shouldn't sit red until someone at Gitwork moves it, and an old one shouldn't need deleting.
 *
 * The Board's write posture (src/server/wiki-board-access.ts resolves the writer): the release is
 * scoped to the writer's client in the WHERE, so another client's release is a 404; a client's
 * write runs inside the board's per-wiki lock and pays into the Schedule's date quota
 * (`consumeBoardQuota(…, "keyDate")`). Only the dates and the hidden switch: the version, name, document and changelog
 * number stay the team's (/api/releases/[id]). A Forge re-import never touches dates, so what the
 * client sets here stays.
 */

import { dispatchNotification } from "@/server/notifications";
import { BoardError, isClientWriter, withBoardLock, type BoardWriter } from "@/server/wiki-board";
import { consumeBoardQuota } from "@/server/wiki-board-limit";
import { releaseLabel } from "@/lib/tasks/releases";

export interface ReleaseDatesInput {
  /** YYYY-MM-DD, or null to clear. Absent leaves it as it is. */
  startDate?: string | null;
  endDate?: string | null;
  /** Hide it from the Timeline (true) or put it back (false). Its cards stay on the Board. */
  hidden?: boolean;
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
    if (isClientWriter(writer)) await consumeBoardQuota(tx, writer.wikiId, "keyDate");
    const timelineHiddenAt =
      input.hidden === undefined ? before.timelineHiddenAt : input.hidden ? (before.timelineHiddenAt ?? new Date()) : null;
    const after = await tx.clientRelease.update({
      where: { id: before.id },
      data: { startDate, endDate, timelineHiddenAt },
      select: { id: true, startDate: true, endDate: true, timelineHiddenAt: true },
    });
    return { before, after };
  });

  const label = releaseLabel(before);
  const hiddenChanged = Boolean(before.timelineHiddenAt) !== Boolean(after.timelineHiddenAt);
  if (hiddenChanged && isClientWriter(writer)) {
    dispatchNotification({
      event: "tasks.client_request",
      workspaceId: before.workspaceId,
      target: { kind: "clientTeam" },
      clientId: writer.clientId,
      title: after.timelineHiddenAt ? `${writer.name} hid ${label} from the timeline` : `${writer.name} put ${label} back on the timeline`,
      body: after.timelineHiddenAt ? "Its cards are still on the Board. Tick Show hidden on the Timeline to see it." : undefined,
      actionUrl: `/app/portal/${before.client.slug}/wiki#board`,
      groupKey: `tasks.client_release_hidden:${before.id}`,
    });
  }
  const moved = dayOf(before.startDate) !== dayOf(after.startDate) || dayOf(before.endDate) !== dayOf(after.endDate);
  if (moved && isClientWriter(writer)) {
    // The team plans around these dates, so a client's move is worth a ping. Grouped per release.
    dispatchNotification({
      event: "tasks.client_request",
      workspaceId: before.workspaceId,
      target: { kind: "clientTeam" },
      clientId: writer.clientId,
      title: `${writer.name} moved the dates of ${label}`,
      body: `Was ${shortDay(before.startDate)} – ${shortDay(before.endDate)}, now ${shortDay(after.startDate)} – ${shortDay(after.endDate)}.`,
      actionUrl: `/app/portal/${before.client.slug}/wiki#board`,
      groupKey: `tasks.client_release_dates:${before.id}`,
    });
  }
  return { id: after.id, startDate: dayOf(after.startDate), endDate: dayOf(after.endDate), hidden: Boolean(after.timelineHiddenAt) };
}
