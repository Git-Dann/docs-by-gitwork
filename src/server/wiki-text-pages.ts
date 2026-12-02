/**
 * Pages: free-text pages in a client's wiki (CLAUDE.md §180) — FAQs, sources of truth,
 * descriptions. Any number per wiki, written in a WYSIWYG editor and stored as Markdown.
 *
 * Two writers:
 *   - the team, on the internal wiki (the route checks it may write to this client);
 *   - the client, on their wiki link, signed in as a wiki user. The route resolves that user;
 *     here every query is scoped to the wiki in its WHERE, so another wiki's page is a 404.
 *
 * A `teamOnly` page is the team's own: it never reaches the client's copy, and to the client it is
 * a 404, the same answer as a page that doesn't exist. Only the team may set or clear it.
 *
 * Two people editing one page: a save carries the `updatedAt` it started from, and is refused
 * (409) when the page changed since, so nobody silently overwrites the other's words.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dispatchNotification } from "@/server/notifications";
import type { WikiTextPage, WikiTextPagesSection } from "@/types/wiki-text-pages";

export const TEXT_PAGE_LIMITS = {
  title: 120,
  /** Characters of Markdown. A long FAQ is ~20k. */
  content: 200_000,
  pagesPerWiki: 100,
  /** A client's writes (create, save, delete) per wiki per hour. */
  clientWritesPerHour: 240,
} as const;

export type TextPageWriter =
  | { kind: "team"; userId: string; name: string }
  | { kind: "client"; wikiUserId: string; name: string };

export class TextPageError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const SELECT = {
  id: true,
  title: true,
  content: true,
  orderKey: true,
  teamOnly: true,
  createdByName: true,
  updatedByName: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.WikiTextPageSelect;

type Row = { id: string; title: string; content: string; orderKey: number; teamOnly: boolean; createdByName: string | null; updatedByName: string | null; createdAt: Date; updatedAt: Date };

function toDTO(r: Row): WikiTextPage {
  return {
    id: r.id,
    title: r.title,
    content: r.content,
    teamOnly: r.teamOnly,
    createdByName: r.createdByName,
    updatedByName: r.updatedByName,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export const EMPTY_TEXT_PAGES: WikiTextPagesSection = { enabled: false, pages: [] };

/** The whole section for the team's copy of the wiki (forPublic drops team-only pages for the client). */
export async function loadWikiTextPages(clientId: string): Promise<WikiTextPagesSection> {
  const wiki = await prisma.clientWiki.findUnique({ where: { clientId }, select: { id: true, pagesEnabled: true } });
  if (!wiki) return EMPTY_TEXT_PAGES;
  return { enabled: wiki.pagesEnabled, pages: await listTextPages(wiki.id, "team") };
}

export async function setWikiTextPagesEnabled(clientId: string, enabled: boolean): Promise<void> {
  await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, pagesEnabled: enabled },
    update: { pagesEnabled: enabled },
    select: { id: true },
  });
}

/** The pages a reader may see, in order: the client's copy never carries a team-only page. */
export async function listTextPages(wikiId: string, audience: "team" | "client"): Promise<WikiTextPage[]> {
  const rows = await prisma.wikiTextPage.findMany({
    where: { wikiId, archivedAt: null, ...(audience === "client" ? { teamOnly: false } : {}) },
    orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
    select: SELECT,
  });
  return rows.map(toDTO);
}

/** Count a client's write against the per-wiki hourly limit, and record it. */
async function consumeClientWrite(wikiId: string): Promise<void> {
  const bucket = `wiki-text-pages:${wikiId}`;
  const since = new Date(Date.now() - 60 * 60 * 1000);
  const hour = await prisma.rateLimitHit.count({ where: { bucket, createdAt: { gte: since } } });
  if (hour >= TEXT_PAGE_LIMITS.clientWritesPerHour) {
    throw new TextPageError(`That's ${TEXT_PAGE_LIMITS.clientWritesPerHour} page changes in the last hour, the most the wiki takes. Everything so far is saved; try again in a little while.`, 429);
  }
  await prisma.rateLimitHit.create({ data: { bucket } });
}

/** A live page this writer may change: the team sees all of them; the client never a team-only one. */
async function loadWritable(wikiId: string, id: string, writer: TextPageWriter) {
  const page = await prisma.wikiTextPage.findFirst({
    where: { id, wikiId, archivedAt: null, ...(writer.kind === "client" ? { teamOnly: false } : {}) },
    select: { id: true, title: true, updatedAt: true },
  });
  if (!page) throw new TextPageError("Not found", 404);
  return page;
}

export async function createTextPage(
  wikiId: string,
  writer: TextPageWriter,
  input: { title: string; content?: string; teamOnly?: boolean },
): Promise<WikiTextPage> {
  if (writer.kind === "client") await consumeClientWrite(wikiId);
  const live = await prisma.wikiTextPage.count({ where: { wikiId, archivedAt: null } });
  if (live >= TEXT_PAGE_LIMITS.pagesPerWiki) {
    throw new TextPageError(`This wiki already has ${TEXT_PAGE_LIMITS.pagesPerWiki} pages. Delete one first.`, 409);
  }
  const last = await prisma.wikiTextPage.findFirst({ where: { wikiId }, orderBy: { orderKey: "desc" }, select: { orderKey: true } });
  const row = await prisma.wikiTextPage.create({
    data: {
      wikiId,
      title: input.title.trim(),
      content: input.content ?? "",
      orderKey: (last?.orderKey ?? 0) + 1,
      teamOnly: writer.kind === "team" ? Boolean(input.teamOnly) : false,
      createdByName: writer.name,
      updatedByName: writer.name,
    },
    select: SELECT,
  });
  if (writer.kind === "client") await notifyTeam(wikiId, `${writer.name} added the page “${row.title}”`, "added");
  return toDTO(row);
}

export async function updateTextPage(
  wikiId: string,
  id: string,
  writer: TextPageWriter,
  input: { title?: string; content?: string; teamOnly?: boolean; baseUpdatedAt?: string },
): Promise<WikiTextPage> {
  if (writer.kind === "client" && input.teamOnly !== undefined) throw new TextPageError("Only Gitwork can change who sees a page.", 403);
  if (writer.kind === "client") await consumeClientWrite(wikiId);
  await loadWritable(wikiId, id, writer);
  const data: { title?: string; content?: string; teamOnly?: boolean; updatedByName: string } = { updatedByName: writer.name };
  if (input.title !== undefined) data.title = input.title.trim();
  if (input.content !== undefined) data.content = input.content;
  if (input.teamOnly !== undefined) data.teamOnly = input.teamOnly;
  // The save lands only on the version it was made from (checked in the same statement).
  const done = await prisma.wikiTextPage.updateMany({
    where: {
      id,
      wikiId,
      archivedAt: null,
      ...(writer.kind === "client" ? { teamOnly: false } : {}),
      ...(input.baseUpdatedAt ? { updatedAt: new Date(input.baseUpdatedAt) } : {}),
    },
    data,
  });
  if (done.count === 0) {
    throw new TextPageError("Someone else saved this page since you opened it. Copy your changes, reload the page, and add them again.", 409);
  }
  const row = await prisma.wikiTextPage.findFirstOrThrow({ where: { id, wikiId }, select: SELECT });
  return toDTO(row);
}

export async function deleteTextPage(wikiId: string, id: string, writer: TextPageWriter): Promise<void> {
  if (writer.kind === "client") await consumeClientWrite(wikiId);
  const page = await loadWritable(wikiId, id, writer);
  await prisma.wikiTextPage.updateMany({ where: { id, wikiId, archivedAt: null }, data: { archivedAt: new Date(), updatedByName: writer.name } });
  if (writer.kind === "client") await notifyTeam(wikiId, `${writer.name} deleted the page “${page.title}”`, "deleted");
}

/** Deleted pages the team can put back, newest first. Titles only. */
export async function listDeletedTextPages(wikiId: string): Promise<Array<{ id: string; title: string; deletedAt: string; deletedByName: string | null }>> {
  const rows = await prisma.wikiTextPage.findMany({
    where: { wikiId, archivedAt: { not: null } },
    orderBy: { archivedAt: "desc" },
    take: 50,
    select: { id: true, title: true, archivedAt: true, updatedByName: true },
  });
  return rows.map((r) => ({ id: r.id, title: r.title, deletedAt: r.archivedAt!.toISOString(), deletedByName: r.updatedByName }));
}

/** The team puts a deleted page back. */
export async function restoreTextPage(wikiId: string, id: string): Promise<WikiTextPage> {
  const done = await prisma.wikiTextPage.updateMany({ where: { id, wikiId, archivedAt: { not: null } }, data: { archivedAt: null } });
  if (done.count === 0) throw new TextPageError("Not found", 404);
  return toDTO(await prisma.wikiTextPage.findFirstOrThrow({ where: { id, wikiId }, select: SELECT }));
}

/** Tell the client's team that the client added or removed a page. Never fails the write. */
async function notifyTeam(wikiId: string, title: string, what: "added" | "deleted"): Promise<void> {
  try {
    const wiki = await prisma.clientWiki.findUnique({
      where: { id: wikiId },
      select: { client: { select: { id: true, slug: true, workspaceId: true } } },
    });
    if (!wiki) return;
    dispatchNotification({
      event: "tasks.client_request",
      workspaceId: wiki.client.workspaceId,
      target: { kind: "clientTeam" },
      clientId: wiki.client.id,
      title,
      body: what === "deleted" ? "It can be put back from Pages in the wiki." : undefined,
      actionUrl: `/app/portal/${wiki.client.slug}/wiki#pages`,
      groupKey: `wiki.text_pages:${wiki.client.id}`,
    });
  } catch (err) {
    console.error("[wiki-text-pages] notification failed", err);
  }
}
