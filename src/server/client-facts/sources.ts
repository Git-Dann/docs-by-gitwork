/**
 * What the fact extractor reads (§374), one loader per kind of source. A loader returns the rows
 * whose content changed after `since`, oldest change first, each as the client it belongs to, a
 * title, the day it was said and its text. `text: null` (or no client) means the source isn't
 * read any more and its facts go.
 *
 * Adding a source is one loader here and one entry in FACT_SOURCE_TYPES (src/lib/client-facts.ts).
 * Slack plugs in that way once §373 indexes it: a loader over the stored messages of a client's
 * channel, one source per thread (or per channel-day), dated by its latest message, with the
 * channel's client as `clientId`. Nothing else changes.
 *
 * Only Foundry's own records. Never My work (§291), never a Foundry OS recording, even one
 * filed under a client (§430).
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { FactSourceType } from "@/lib/client-facts";
import { LOADERS as KNOWLEDGE_LOADERS } from "@/server/knowledge/sources";

export interface FactSource {
  sourceId: string;
  /** Null: not read (client-less), and any facts it had go. */
  clientId: string | null;
  title: string;
  /** The day it was said: a meeting's start, a thread's latest message. */
  sourceDate: Date;
  /** What the cursor moves on: the last change to anything in the source. */
  updatedAt: Date;
  /** Null: nothing to read (empty, archived), and any facts it had go. */
  text: string | null;
}

export type FactLoader = (workspaceId: string, since: Date | null, take: number) => Promise<FactSource[]>;

/** Meetings: the same reading the knowledge layer does (summary, decisions, actions, notes). */
const meetings: FactLoader = async (workspaceId, since, take) => {
  const rows = await KNOWLEDGE_LOADERS.meeting(workspaceId, since, take);
  return rows.map((r) => ({ sourceId: r.sourceId, clientId: r.clientId, title: r.title, sourceDate: r.sourceDate, updatedAt: r.updatedAt, text: r.text }));
};

/** At most this many messages of a thread are read, the latest ones. */
const THREAD_MESSAGES = 40;

/**
 * Client request threads in the wiki (§69, §134): a request with at least one reply. A reply
 * doesn't touch the request's own `updatedAt`, so a thread's last change is worked out across
 * the request and its replies (written, edited or deleted).
 */
const requests: FactLoader = async (workspaceId, since, take) => {
  // GREATEST skips nulls: a thread nobody edited is dated by its newest reply.
  const changed = await prisma.$queryRaw<Array<{ id: string; activity: Date }>>(Prisma.sql`
    SELECT i."id",
           GREATEST(i."updatedAt", MAX(c."createdAt"), MAX(c."editedAt"), MAX(c."deletedAt")) AS "activity"
    FROM "ClientWikiIntakeItem" i
    JOIN "ClientWiki" w ON w."id" = i."wikiId"
    JOIN "Client" wc ON wc."id" = w."clientId"
    JOIN "ClientWikiIntakeComment" c ON c."intakeItemId" = i."id"
    WHERE wc."workspaceId" = ${workspaceId}
    GROUP BY i."id"
    ${since ? Prisma.sql`HAVING GREATEST(i."updatedAt", MAX(c."createdAt"), MAX(c."editedAt"), MAX(c."deletedAt")) > ${since}` : Prisma.empty}
    ORDER BY "activity" ASC, i."id" ASC
    LIMIT ${take}`);
  if (!changed.length) return [];
  const items = await prisma.clientWikiIntakeItem.findMany({
    where: { id: { in: changed.map((c) => c.id) }, wiki: { client: { workspaceId } } },
    select: {
      id: true,
      title: true,
      description: true,
      type: true,
      status: true,
      requestedBy: true,
      createdAt: true,
      wiki: { select: { clientId: true } },
      comments: {
        where: { deletedAt: null },
        select: { authorKind: true, authorName: true, body: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: THREAD_MESSAGES,
      },
    },
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  return changed.flatMap((c) => {
    const item = byId.get(c.id);
    if (!item) return [];
    const replies = [...item.comments].reverse().filter((r) => r.body.trim());
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const text = replies.length
      ? [
          `Request (${item.type.toLowerCase()}, ${item.status.toLowerCase()}) raised ${day(item.createdAt)}${item.requestedBy ? ` by ${item.requestedBy}` : ""}: ${item.title}`,
          item.description?.trim() ? `Description: ${item.description.trim()}` : "",
          "Thread:",
          ...replies.map((r) => `- ${day(r.createdAt)} ${r.authorName} (${r.authorKind === "TEAM" ? "Gitwork" : "client"}): ${r.body.trim()}`),
        ]
          .filter(Boolean)
          .join("\n")
      : null;
    const latest = replies.at(-1)?.createdAt ?? item.createdAt;
    return [{ sourceId: item.id, clientId: item.wiki.clientId, title: item.title, sourceDate: latest, updatedAt: c.activity, text }];
  });
};

export const FACT_LOADERS: Record<FactSourceType, FactLoader> = {
  meeting: meetings,
  request: requests,
};

/** Which of these source ids still exist, for the sweep that removes facts of deleted sources. */
export async function existingFactSourceIds(type: FactSourceType, workspaceId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const select = { id: true } as const;
  const rows: Array<{ id: string }> =
    type === "meeting"
      ? // A Foundry OS recording counts as gone (§430): the meetings loader (the knowledge one)
        // returns it with text null, and the daily sweep removes facts pulled before that.
        await prisma.meeting.findMany({ where: { workspaceId, id: { in: ids }, clientId: { not: null }, source: { not: "FOUNDRY_OS" } }, select })
      : await prisma.clientWikiIntakeItem.findMany({ where: { wiki: { client: { workspaceId } }, id: { in: ids } }, select });
  return new Set(rows.map((r) => r.id));
}
