/**
 * A client changing their own Board or plan (§285): renaming or moving a release, hiding or
 * deleting a card, adding or removing a page. Each was its own "client request" notification
 * that could ring a phone, so one client tidying their plan for an hour filled the bell. Now
 * they are `wiki.board_activity`: in-app only, in the bell's Clients tab, and one row a person
 * a client a day ("Luke made 4 changes to the plan today", the latest underneath).
 *
 * A NEW request, or new cards on the Board, is still `tasks.client_request`: that is the client
 * asking for something, and it stays in For you.
 */

import { dispatchNotification } from "@/server/notifications";

const DAY_MS = 24 * 60 * 60 * 1000;

export function notifyBoardActivity(input: {
  workspaceId: string;
  clientId: string;
  /** Who made the change, for the grouped title. */
  actorName: string;
  /** What happened, as a sentence: "Luke renamed v2.0.9 to v2.0.10". */
  change: string;
  /** Extra detail, shown while the row holds only this change. */
  detail?: string;
  actionUrl: string;
}): void {
  const day = new Date().toISOString().slice(0, 10);
  dispatchNotification({
    event: "wiki.board_activity",
    workspaceId: input.workspaceId,
    target: { kind: "clientTeam" },
    clientId: input.clientId,
    title: input.change,
    titleForCount: (n) => (n === 1 ? input.change : `${input.actorName} made ${n} changes to the plan today`),
    body: input.detail,
    bodyForCount: (n) => (n === 1 ? input.detail ?? null : `Latest: ${input.change}`),
    actionUrl: input.actionUrl,
    groupKey: `wiki.board_activity:${input.clientId}:${day}:${input.actorName.toLowerCase()}`,
    groupWindowMs: DAY_MS,
  });
}
