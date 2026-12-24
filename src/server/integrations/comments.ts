/**
 * Comments between a card and the client's tool (CLAUDE.md §483).
 *
 *   In    what's said on a linked item there becomes a note here, under the name of whoever said
 *         it. From the first run after connecting: a project's old conversations stay where they are.
 *   Out   a note is only ever sent because the person writing it ticked the box (comment-send.ts).
 *         ⚠️ Nothing in a sync sends one. Notes are Gitwork's own working, and there's no way to
 *         tell from the words which would be safe for the client to read.
 *
 * Editing or deleting one, on either side, leaves the other's as it was.
 */

import { prisma } from "@/lib/prisma";
import { providerInfo, type IntegrationProviderId } from "@/lib/integrations/providers";
import type { ExternalComment, ItemRef, ProviderComments, WriteContext } from "@/server/integrations/adapters/types";

/** The words alone: a tool may have changed the marks around them. */
const wordsOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Put one on its card. True when it's new here. */
async function take(at: { connectionId: string; provider: IntegrationProviderId; workspaceId: string; clientId: string }, c: ExternalComment): Promise<boolean> {
  const link = await prisma.integrationLink.findFirst({
    where: { connectionId: at.connectionId, entityType: "TASK", ...("id" in c.item ? { externalId: c.item.id } : { externalKey: c.item.key }) },
    select: { localId: true },
  });
  if (!link) return false;
  const task = await prisma.task.findFirst({ where: { id: link.localId, workspaceId: at.workspaceId, clientId: at.clientId }, select: { id: true } });
  if (!task) return false;
  const here = { taskId: task.id, via: at.provider };
  if (await prisma.taskComment.findFirst({ where: { ...here, externalId: c.id }, select: { id: true } })) return false;
  // One of ours whose answer never reached us: it got there after all.
  const unsure = await prisma.taskComment.findMany({ where: { ...here, sendState: { in: ["SENDING", "FAILED"] } }, select: { id: true, body: true, author: { select: { name: true } } } });
  const from = unsure.length ? (await prisma.workspace.findUniqueOrThrow({ where: { id: at.workspaceId }, select: { name: true } })).name : "";
  const ours = unsure.find((o) => wordsOf(c.body) === wordsOf(outgoing(from, o)));
  if (ours) {
    await prisma.taskComment.updateMany({ where: { id: ours.id }, data: { sendState: "SENT", sendError: null, externalId: c.id } });
    return false;
  }
  await prisma.taskComment.create({ data: { ...here, authorId: null, externalAuthor: c.author ?? "Someone", externalId: c.id, body: c.body, createdAt: c.at } });
  await tell(task.id, at.provider, c).catch((err: unknown) => console.warn("[integrations] couldn't tell anybody about a comment", { taskId: task.id, error: (err as Error).message }));
  return true;
}

/** The people on the card, as they'd be told of a note made here. */
async function tell(taskId: string, provider: IntegrationProviderId, c: ExternalComment): Promise<void> {
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { title: true, workspaceId: true, clientId: true, assigneeId: true, assignees: { select: { id: true } }, client: { select: { slug: true } } } });
  if (!task) return;
  const userIds = task.assignees?.length ? task.assignees.map((a) => a.id) : task.assigneeId ? [task.assigneeId] : [];
  if (!userIds.length) return;
  const { dispatchNotification } = await import("@/server/notifications");
  dispatchNotification({
    event: "tasks.commented",
    workspaceId: task.workspaceId,
    target: { kind: "users", userIds },
    clientId: task.clientId,
    title: `${c.author ?? "Someone"} commented in ${providerInfo(provider).label} on "${task.title}"`,
    titleForCount: (n) => (n === 1 ? `New comment on "${task.title}"` : `${n} new comments on "${task.title}"`),
    body: c.body.slice(0, 140),
    actionUrl: `/app/portal/${task.client.slug}/tasks?task=${taskId}`,
    groupKey: `tasks.commented:${taskId}`,
    metadata: { taskId },
  });
}

/** A note as anybody outside reads it: who was mentioned by name, without an @ that means somebody else there. */
export function plainNote(body: string): string {
  return body.replace(/@\[([^\]]+)\]\([^)]+\)/g, (_all, name: string) => name.trim()).trim();
}

/** What's added to the tool: it opens with who wrote it, as the account it's added by may be the client's own. */
export function outgoing(business: string, note: { body: string; author: { name: string | null } | null }): string {
  const who = note.author?.name?.trim();
  return `${who ? `${who} (${business})` : business}:\n\n${plainNote(note.body)}`;
}

export interface CommentReader {
  /** Straight after an item is read. False when it should be come back for. */
  item(item: ItemRef, changedAt: Date | null): Promise<boolean>;
  /** Once the items are in, for a tool that's asked for everything at once. */
  rest(since: Date): Promise<boolean>;
  taken(): number;
}

/**
 * Reading them, for one run. Never fails it: the cards matter more. A key that isn't allowed to
 * read comments is said once and not asked again until the next run.
 */
export function commentReader(at: Parameters<typeof take>[0], source: WriteContext, comments: ProviderComments | undefined, from: Date | null, note: (m: string) => void): CommentReader {
  let stopped = !comments || !from;
  let taken = 0;
  const read = async (since: Date, item: ItemRef | null): Promise<boolean> => {
    try {
      const found = await comments!.read(source, since, item);
      for (const c of found.sort((a, b) => a.at.getTime() - b.at.getTime())) if (await take(at, c)) taken++;
      return true;
    } catch (err) {
      stopped = true;
      const e = err as Error & { status?: number };
      note(`${providerInfo(at.provider).label}'s comments couldn't be read this time: ${e.message.slice(0, 200)}`);
      // A no won't change by asking again; anything else might.
      return (e.status ?? 500) < 500;
    }
  };
  return {
    async item(item, changedAt) {
      if (stopped || comments!.everywhere || (changedAt && changedAt < from!)) return true;
      return read(from!, item);
    },
    async rest(since) {
      if (stopped || !comments!.everywhere) return true;
      return read(since > from! ? since : from!, null);
    },
    taken: () => taken,
  };
}
