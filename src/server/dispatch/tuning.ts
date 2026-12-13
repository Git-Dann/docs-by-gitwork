/**
 * Tune Dispatch (§304): answer ratings and the Answer audit.
 *
 * Privacy: chats stay private to their owner. A rating is the one way a person shares part of
 * one: `rateAnswer` reads the caller's OWN chat (getOwnConversation), copies that one question
 * and answer onto the rating, and nothing else. The audit reads ratings only, never chats.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { getOwnConversation } from "@/server/dispatch/assistant/store";
import { toolStatus } from "@/server/dispatch/assistant/tools";
import { asPriority, type LibraryPriority } from "@/lib/dispatch/library";
import {
  asCause,
  chatTurns,
  answerSignal,
  asSignal,
  clipText,
  matchTurn,
  RATING_COMMENT_MAX,
  summarise,
  type AnswerSignal,
  type Rating,
  type RootCause,
  type TuningSummary,
} from "@/lib/dispatch/tuning";


export class RatingTurnError extends Error {
  readonly status = 404;
}

export interface RatingInput {
  conversationId: string;
  /** Which answer in the chat, counting questions from 0. */
  turn: number;
  rating: Rating;
  comment?: string | null;
  /** The opening of the answer the panel shows, to find the right turn (see matchTurn). */
  answerStart?: string | null;
}

/** Rate one answer in the caller's own chat. One rating per person per answer: a second replaces it. */
export async function rateAnswer(user: EffectiveUser, input: RatingInput): Promise<{ id: string; rating: Rating; turn: number }> {
  const conv = await getOwnConversation(user, input.conversationId);
  const rows = await prisma.dispatchMessage.findMany({
    where: { conversationId: conv.id },
    orderBy: { createdAt: "asc" },
    select: { role: true, content: true },
  });
  const turns = chatTurns(rows);
  const index = matchTurn(turns, input.turn, input.answerStart);
  const turn = turns[index];
  if (!turn || !turn.answer) throw new RatingTurnError("That answer isn't in this chat.");

  const comment = input.comment?.trim() ? input.comment.trim().slice(0, RATING_COMMENT_MAX) : null;
  const data = {
    rating: input.rating,
    comment: input.rating === "down" ? comment : null,
    question: clipText(turn.question),
    answer: clipText(turn.answer),
    used: { tools: turn.tools, library: turn.library },
    // Read from the answer itself, never taken from the caller (§305).
    signal: answerSignal(turn.answer),
    // A thumbs up needs no review. A thumbs down (re)opens.
    status: input.rating === "up" ? "resolved" : "open",
    cause: null,
    note: null,
    resolvedById: null,
    resolvedAt: null,
  };
  const existing = await prisma.dispatchAnswerRating.findFirst({
    where: { workspaceId: user.workspaceId, userId: user.id, conversationId: conv.id, turn: index },
    select: { id: true },
  });
  const saved = existing
    ? await prisma.dispatchAnswerRating.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.dispatchAnswerRating.create({
        data: {
          ...data,
          workspaceId: user.workspaceId,
          userId: user.id,
          conversationId: conv.id,
          turn: index,
          clientId: conv.clientId || null,
          surface: conv.surface,
        },
        select: { id: true },
      });
  return { id: saved.id, rating: input.rating, turn: index };
}

/** The caller's own ratings in one chat, so the panel shows what they already rated. */
export async function ownRatings(user: EffectiveUser, conversationId: string): Promise<{ turn: number; rating: Rating }[]> {
  const rows = await prisma.dispatchAnswerRating.findMany({
    where: { workspaceId: user.workspaceId, userId: user.id, conversationId },
    select: { turn: true, rating: true },
  });
  return rows.map((r) => ({ turn: r.turn, rating: r.rating === "up" ? "up" : "down" }));
}

// ─── The Answer audit (Super Admins) ─────────────────────────────────────────

export type AuditFilter = "review" | "no_answer" | "low_confidence" | "down" | "up" | "resolved";

export interface RatingSummaryRow {
  id: string;
  rating: Rating;
  status: "open" | "resolved";
  question: string;
  comment: string | null;
  cause: RootCause | null;
  signal: AnswerSignal | null;
  by: string | null;
  client: { id: string; name: string } | null;
  createdAt: string;
}

export interface RatedSource {
  id: string;
  title: string;
  sourceUrl: string | null;
  priority: LibraryPriority;
  client: { id: string; name: string } | null;
}

export interface RatingDetail extends RatingSummaryRow {
  answer: string;
  /** What Dispatch did, in words ("Searching the library"). */
  steps: string[];
  /** Library entries it read. One deleted since is left out. */
  sources: RatedSource[];
  note: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

const WINDOW_DAYS = 90;

function whereFor(filter: AuditFilter) {
  if (filter === "review") return { rating: "down", status: "open" };
  // The two queues are what still needs a look, as their badges count (open only).
  if (filter === "no_answer" || filter === "low_confidence") return { rating: "down", status: "open", signal: filter };
  if (filter === "down") return { rating: "down" };
  if (filter === "up") return { rating: "up" };
  return { rating: "down", status: "resolved" };
}

async function names(workspaceId: string, userIds: string[], clientIds: string[]) {
  const [users, clients] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : [],
    clientIds.length ? prisma.workspaceClient.findMany({ where: { id: { in: clientIds }, workspaceId }, select: { id: true, name: true } }) : [],
  ]);
  return {
    user: new Map(users.map((u) => [u.id, u.name || u.email || null])),
    client: new Map(clients.map((c) => [c.id, c.name])),
  };
}

type RatingRow = {
  id: string;
  userId: string;
  clientId: string | null;
  rating: string;
  status: string;
  question: string;
  comment: string | null;
  cause: string | null;
  signal: string | null;
  createdAt: Date;
};

function toSummary(r: RatingRow, n: Awaited<ReturnType<typeof names>>): RatingSummaryRow {
  const clientName = r.clientId ? n.client.get(r.clientId) : undefined;
  return {
    id: r.id,
    rating: r.rating === "up" ? "up" : "down",
    status: r.status === "resolved" ? "resolved" : "open",
    question: r.question,
    comment: r.comment,
    cause: asCause(r.cause),
    signal: asSignal(r.signal),
    by: n.user.get(r.userId) ?? null,
    client: r.clientId && clientName ? { id: r.clientId, name: clientName } : null,
    createdAt: r.createdAt.toISOString(),
  };
}

const SUMMARY_SELECT = { id: true, userId: true, clientId: true, rating: true, status: true, question: true, comment: true, cause: true, signal: true, createdAt: true } as const satisfies Prisma.DispatchAnswerRatingSelect;

/** Figures for the last 90 days, and the list for one filter (newest first). */
export async function listRatings(
  workspaceId: string,
  filter: AuditFilter,
  now = new Date(),
): Promise<{ summary: TuningSummary; ratings: RatingSummaryRow[]; windowDays: number; signals: Record<AnswerSignal, number> }> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const [all, rows] = await Promise.all([
    prisma.dispatchAnswerRating.findMany({ where: { workspaceId, createdAt: { gte: since } }, select: { rating: true, status: true, signal: true } }),
    prisma.dispatchAnswerRating.findMany({
      // The same window as the counts, so nothing is listed that isn't counted.
      where: { workspaceId, createdAt: { gte: since }, ...whereFor(filter) },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: SUMMARY_SELECT,
    }),
  ]);
  const n = await names(workspaceId, [...new Set(rows.map((r) => r.userId))], [...new Set(rows.flatMap((r) => (r.clientId ? [r.clientId] : [])))]);
  const open = (sig: AnswerSignal) => all.filter((r) => r.rating === "down" && r.status === "open" && r.signal === sig).length;
  return {
    summary: summarise(all),
    ratings: rows.map((r) => toSummary(r, n)),
    windowDays: WINDOW_DAYS,
    signals: { no_answer: open("no_answer"), low_confidence: open("low_confidence") },
  };
}

function usedOf(used: unknown): { tools: string[]; library: string[] } {
  const u = (used && typeof used === "object" ? used : {}) as { tools?: unknown; library?: unknown };
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { tools: strings(u.tools), library: strings(u.library) };
}

export async function getRating(workspaceId: string, id: string): Promise<RatingDetail | null> {
  const r = await prisma.dispatchAnswerRating.findFirst({
    where: { id, workspaceId },
    select: { ...SUMMARY_SELECT, answer: true, used: true, note: true, resolvedById: true, resolvedAt: true },
  });
  if (!r) return null;
  const used = usedOf(r.used);
  const files = used.library.length
    ? await prisma.libraryFile.findMany({
        where: { id: { in: used.library }, workspaceId },
        select: { id: true, title: true, sourceUrl: true, priority: true, clientId: true },
      })
    : [];
  const n = await names(
    workspaceId,
    [r.userId, ...(r.resolvedById ? [r.resolvedById] : [])],
    [...new Set([r.clientId, ...files.map((f) => f.clientId)].filter((c): c is string => !!c))],
  );
  const byId = new Map(files.map((f) => [f.id, f]));
  const steps = [...new Set(used.tools.map((t) => toolStatus(t)))];
  return {
    ...toSummary(r, n),
    answer: r.answer,
    steps,
    sources: used.library.flatMap((lid) => {
      const f = byId.get(lid);
      if (!f) return [];
      const clientName = f.clientId ? n.client.get(f.clientId) : undefined;
      return [{ id: f.id, title: f.title, sourceUrl: f.sourceUrl, priority: asPriority(f.priority), client: f.clientId && clientName ? { id: f.clientId, name: clientName } : null }];
    }),
    note: r.note,
    resolvedBy: r.resolvedById ? (n.user.get(r.resolvedById) ?? null) : null,
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  };
}

export interface ReviewInput {
  cause?: RootCause | null;
  note?: string | null;
  status?: "open" | "resolved";
}

/** Record a cause and a note, and resolve or reopen. Returns null when it isn't this workspace's. */
export async function reviewRating(user: EffectiveUser, id: string, input: ReviewInput): Promise<RatingDetail | null> {
  const found = await prisma.dispatchAnswerRating.findFirst({ where: { id, workspaceId: user.workspaceId }, select: { id: true } });
  if (!found) return null;
  await prisma.dispatchAnswerRating.update({
    where: { id },
    data: {
      ...(input.cause !== undefined ? { cause: input.cause } : {}),
      ...(input.note !== undefined ? { note: input.note?.trim() ? input.note.trim().slice(0, RATING_COMMENT_MAX) : null } : {}),
      ...(input.status === "resolved" ? { status: "resolved", resolvedById: user.id, resolvedAt: new Date() } : {}),
      ...(input.status === "open" ? { status: "open", resolvedById: null, resolvedAt: null } : {}),
    },
  });
  return getRating(user.workspaceId, id);
}
