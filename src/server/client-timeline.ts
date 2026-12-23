// Client timeline — public Gantt share management + the public (no-auth) read.
//
// The public timeline is client-facing: feature blocks + task names + progress, and each
// task's card in the client's copy (§439): who's on it by short name, status, acceptance
// criteria. Never emails, a dev task's notes, or internal status chatter.

import { blockSpan } from "@/lib/gantt-span";
import { projectProgress } from "@/lib/wiki-delivery";
import { releaseLabel, releaseProgress, releaseSpan, releaseStatusCounts, safeReleaseDocUrl, sortReleases } from "@/lib/tasks/releases";
import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { workspaceRefusal } from "@/server/workspaces/gate";
import { type EffectiveUser, ForbiddenError } from "@/server/auth/effective-user";
import { assertClientInScope } from "@/server/tasks";
import { buildTaskStatusCounts } from "@/types/tasks";
import { loadTimelineCards } from "@/server/wiki-board";
import type {
  TimelineShareDTO,
  PublicTimelineDTO,
  PublicTimelineBlock,
} from "@/types/tasks";

function mintToken(): string {
  return randomBytes(18).toString("base64url");
}

function shareDTO(client: {
  timelineShareToken: string | null;
  timelineShareEnabled: boolean;
}): TimelineShareDTO {
  return {
    enabled: client.timelineShareEnabled && Boolean(client.timelineShareToken),
    token: client.timelineShareToken,
    url: client.timelineShareToken ? `/timeline/${client.timelineShareToken}` : null,
  };
}

export async function getTimelineShare(
  user: EffectiveUser,
  clientId: string,
): Promise<TimelineShareDTO> {
  await assertClientInScope(user, clientId);
  const client = await prisma.workspaceClient.findFirst({
    where: { id: clientId, workspaceId: user.workspaceId },
    select: { timelineShareToken: true, timelineShareEnabled: true },
  });
  if (!client) throw new ForbiddenError("Client not found");
  return shareDTO(client);
}

export async function setTimelineShare(
  user: EffectiveUser,
  clientId: string,
  enabled: boolean,
): Promise<TimelineShareDTO> {
  await assertClientInScope(user, clientId);
  const client = await prisma.workspaceClient.findFirst({
    where: { id: clientId, workspaceId: user.workspaceId },
    select: { timelineShareToken: true },
  });
  if (!client) throw new ForbiddenError("Client not found");

  // Mint a token on first enable; keep it across toggles so the URL is stable.
  const nextToken = client.timelineShareToken ?? (enabled ? mintToken() : null);
  const updated = await prisma.workspaceClient.update({
    where: { id: clientId },
    data: { timelineShareEnabled: enabled, timelineShareToken: nextToken },
    select: { timelineShareToken: true, timelineShareEnabled: true },
  });
  return shareDTO(updated);
}

/** Public read — no auth. Returns null when the token is unknown or sharing is off. */
export async function getPublicTimeline(shareToken: string): Promise<PublicTimelineDTO | null> {
  // §430: an archived client's share stops with it, and a suspended business serves nothing.
  const client = await prisma.workspaceClient.findFirst({
    where: { timelineShareToken: shareToken, timelineShareEnabled: true, status: { not: "ARCHIVED" } },
    select: { id: true, name: true, workspaceId: true },
  });
  if (!client) return null;
  if (await workspaceRefusal(client.workspaceId, "read")) return null;

  const blocks = await prisma.featureBlock.findMany({
    where: { clientId: client.id },
    orderBy: [{ orderKey: "asc" }, { startDate: "asc" }],
    include: {
      // Top-level, active tasks only — matches the internal Tasks Gantt
      // (feature-blocks.ts) and the wiki Timeline (wiki.ts's loadWikiTimeline),
      // so this share can't drift from either.
      tasks: {
        where: { parentId: null, archivedAt: null },
        select: { id: true, title: true, status: true, dueDate: true },
        orderBy: { orderKey: "asc" },
      },
    },
  });
  // Every live top-level task, so work on no phase counts toward the headline figure —
  // the same set the wiki Timeline uses (loadWikiTimeline), worked out the same way.
  const allTasks = await prisma.task.findMany({
    where: { clientId: client.id, parentId: null, archivedAt: null },
    select: { id: true, status: true },
  });

  // Sections render once they have a span — explicit dates, or derived from the
  // date range of their tasks' due dates (so undated sections still appear).
  const publicBlocks: PublicTimelineBlock[] = blocks
    .map((b): PublicTimelineBlock | null => {
      const span = blockSpan(b, b.tasks.map((t) => t.dueDate));
      if (!span) return null;
      const taskCount = b.tasks.length;
      const doneCount = b.tasks.filter((t) => t.status === "DONE").length;
      return {
        id: b.id,
        name: b.name,
        description: b.description,
        startDate: span.startDate,
        endDate: span.endDate,
        estimated: span.estimated,
        color: b.color,
        progress: taskCount === 0 ? 0 : Math.round((doneCount / taskCount) * 100),
        tasks: b.tasks.map((t) => ({ id: t.id, title: t.title, done: t.status === "DONE" })),
        statusCounts: buildTaskStatusCounts(b.tasks),
      };
    })
    .filter((b): b is PublicTimelineBlock => b !== null);

  // Loose work, by subtraction exactly as loadWikiTimeline does: a block dropped for having
  // no resolvable span puts its tasks back in the loose set.
  const onTimeline = new Set(
    blocks.flatMap((b) => (publicBlocks.some((pb) => pb.id === b.id) ? b.tasks.map((t) => t.id) : [])),
  );
  const loose = allTasks.filter((t) => !onTimeline.has(t.id)).map((t) => ({ done: t.status === "DONE" }));
  // The ONE project rule — this share page must say what the wiki says.
  const overallPercent = projectProgress({ blocks: publicBlocks, unassigned: loose }).percent;

  // Releases, built exactly like the wiki Timeline's (loadWikiTimeline): own dates, else
  // estimated from their tasks' due dates; titles and done-ness only.
  const releaseRows = await prisma.clientRelease.findMany({
    where: { clientId: client.id },
    include: {
      client: { select: { releasesUseChangelog: true } },
      tasks: {
        where: { parentId: null, archivedAt: null },
        select: { id: true, title: true, status: true, dueDate: true },
        orderBy: { orderKey: "asc" },
      },
    },
  });
  const publicReleases: PublicTimelineBlock[] = sortReleases(releaseRows)
    .map((r): PublicTimelineBlock | null => {
      const span = releaseSpan(r, r.tasks);
      if (!span) return null;
      return {
        id: r.id,
        name: releaseLabel(r),
        description: null,
        startDate: span.startDate,
        endDate: span.endDate,
        estimated: span.estimated,
        color: null,
        progress: releaseProgress(r.tasks),
        tasks: r.tasks.map((t) => ({ id: t.id, title: t.title, done: t.status === "DONE" })),
        statusCounts: releaseStatusCounts(r.tasks),
        docUrl: safeReleaseDocUrl(r.docUrl),
      };
    })
    .filter((b): b is PublicTimelineBlock => b !== null);

  const milestoneRows = await prisma.milestone.findMany({
    where: { clientId: client.id },
    orderBy: { date: "asc" },
    select: { id: true, name: true, date: true, color: true },
  });

  // Each listed task's card (§439). A failure costs the cards, not the page.
  const listed = [...publicBlocks, ...publicReleases].flatMap((b) => b.tasks.flatMap((t) => (t.id ? [t.id] : [])));
  const cardData = await loadTimelineCards(client.id, listed).catch((err) => {
    console.error("[timeline] cards failed", err);
    return null;
  });

  return {
    clientName: client.name,
    generatedAt: new Date().toISOString(),
    overallPercent,
    blocks: publicBlocks,
    releases: publicReleases,
    milestones: milestoneRows.map((m) => ({
      id: m.id,
      name: m.name,
      date: m.date.toISOString(),
      color: m.color,
    })),
    ...(cardData ? { cards: cardData.cards, cardReleases: cardData.releases } : {}),
  };
}
