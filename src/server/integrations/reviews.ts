/**
 * What a sync wouldn't decide on its own (CLAUDE.md §445): items that look like a card already on
 * the board, and everything the AI collected. A person links each to a card, makes a new one, or
 * skips it. Skipping is remembered, so the next sync doesn't ask again.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { MatchCandidate } from "@/lib/integrations/board-match";
import type { FieldMap } from "@/lib/integrations/three-way";
import { recordAuditEntry } from "@/server/audit-log";
import { createLinkedTask, linkExistingTask, nextOrderKey, peopleOf } from "@/server/integrations/engine";
import { IntegrationError } from "@/server/integrations/connections";
import type { IntegrationReviewDTO, IntegrationReviewPage, ReviewDecision, ReviewOutcome } from "@/types/integrations";

export const REVIEW_PAGE_SIZE = 10;

export interface ReviewScope {
  workspaceId: string;
  clientId: string;
  connectionId: string;
}

const object = (v: unknown): Prisma.JsonObject => (v && typeof v === "object" && !Array.isArray(v) ? (v as Prisma.JsonObject) : {});

async function requireConnection(scope: ReviewScope) {
  const c = await prisma.integrationConnection.findFirst({
    where: { id: scope.connectionId, workspaceId: scope.workspaceId, clientId: scope.clientId },
    select: { id: true, provider: true, config: true },
  });
  if (!c) throw new IntegrationError("Connection not found.", 404);
  return c;
}

export async function listReviews(scope: ReviewScope, page = 0): Promise<IntegrationReviewPage> {
  await requireConnection(scope);
  const where = { connectionId: scope.connectionId, status: "PENDING" as const };
  const total = await prisma.integrationReview.count({ where });
  const at = Math.min(Math.max(0, page), Math.max(0, Math.ceil(total / REVIEW_PAGE_SIZE) - 1));
  const rows = await prisma.integrationReview.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: at * REVIEW_PAGE_SIZE, take: REVIEW_PAGE_SIZE });
  // A suggested card may have been linked, moved or deleted since: only offer what still works.
  const suggested = rows.flatMap((r) => (r.candidates as unknown as MatchCandidate[]).map((c) => c.taskId));
  const usable = new Map((await usableCards(scope, suggested)).map((t) => [t.id, t.title]));
  const reviews = rows.map((r): IntegrationReviewDTO => {
    const f = object(r.fields);
    return {
      id: r.id,
      externalKey: r.externalKey,
      url: r.url,
      title: r.title,
      description: typeof f.description === "string" ? f.description.slice(0, 1000) : null,
      status: String(f.status ?? "TODO"),
      dueDate: typeof f.dueDate === "string" ? f.dueDate : null,
      reason: r.reason,
      candidates: (r.candidates as unknown as MatchCandidate[]).flatMap((c) => (usable.has(c.taskId) ? [{ ...c, title: usable.get(c.taskId)! }] : [])),
    };
  });
  return { reviews, total, page: at, pageSize: REVIEW_PAGE_SIZE };
}

/** Of these cards, the ones an item can be linked to: this client's, live, top-level, not linked. */
async function usableCards(scope: ReviewScope, ids: string[]): Promise<{ id: string; title: string }[]> {
  if (!ids.length) return [];
  const [cards, links] = await Promise.all([
    prisma.task.findMany({ where: { id: { in: ids }, workspaceId: scope.workspaceId, clientId: scope.clientId, archivedAt: null, parentId: null }, select: { id: true, title: true } }),
    prisma.integrationLink.findMany({ where: { entityType: "TASK", localId: { in: ids } }, select: { localId: true } }),
  ]);
  const taken = new Set(links.map((l) => l.localId));
  return cards.filter((c) => !taken.has(c.id));
}

/** Carry out decisions one by one: one that can't be done is reported, and the rest still happen. */
export async function decideReviews(scope: ReviewScope, decisions: readonly ReviewDecision[], actorId: string): Promise<ReviewOutcome> {
  const connection = await requireConnection(scope);
  const people = peopleOf(connection.provider, connection.config);
  const out: ReviewOutcome = { linked: 0, created: 0, skipped: 0, failed: [] };
  for (const d of decisions) {
    const review = await prisma.integrationReview.findFirst({ where: { id: d.id, connectionId: scope.connectionId } });
    if (!review || review.status !== "PENDING") {
      out.failed.push({ id: d.id, title: review?.title ?? "", message: review ? "Someone has already dealt with this." : "It isn't there any more." });
      continue;
    }
    const item = {
      id: review.externalId,
      key: review.externalKey,
      fields: object(review.fields) as FieldMap,
      meta: object(review.meta),
      updatedAt: null,
    };
    try {
      if (d.action === "link" && !(await usableCards(scope, [d.taskId])).length) throw new IntegrationError("That card can't be linked: it's linked already, archived, a subtask, or gone.", 409);
      const orderKey = d.action === "create" ? await nextOrderKey(scope.workspaceId, scope.clientId, String(item.fields.status ?? "TODO")) : 0;
      await prisma.$transaction(async (tx) => {
        const status = d.action === "link" ? "LINKED" : d.action === "create" ? "CREATED" : "SKIPPED";
        // The claim: whoever gets here second changes nothing.
        const claimed = await tx.integrationReview.updateMany({ where: { id: review.id, status: "PENDING" }, data: { status, decidedById: actorId, decidedAt: new Date() } });
        if (!claimed.count) throw new IntegrationError("Someone has already dealt with this.", 409);
        if (d.action === "skip") return;
        if (await tx.integrationLink.findFirst({ where: { connectionId: scope.connectionId, entityType: "TASK", externalId: item.id }, select: { id: true } })) {
          throw new IntegrationError("A sync has already put this on the board.", 409);
        }
        if (d.action === "link") await linkExistingTask(tx, { ...scope, people }, d.taskId, item);
        else await createLinkedTask(tx, { ...scope, provider: connection.provider, actorId, people }, item, orderKey);
      });
      if (d.action === "link") out.linked++;
      else if (d.action === "create") out.created++;
      else out.skipped++;
    } catch (err) {
      out.failed.push({ id: d.id, title: review.title, message: err instanceof Error ? err.message : "It couldn't be saved." });
    }
  }
  if (out.linked || out.created || out.skipped) {
    await recordAuditEntry({
      workspaceId: scope.workspaceId,
      actorId,
      action: "integrations.reviews.decided",
      target: scope.clientId,
      metadata: { connectionId: scope.connectionId, linked: out.linked, created: out.created, skipped: out.skipped },
    });
  }
  return out;
}
