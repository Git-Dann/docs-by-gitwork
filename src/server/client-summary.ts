/**
 * The client summary board — fetching only. The triage and ordering are pure and live
 * in `src/lib/client-summary.ts`.
 *
 * ⚠️ Everything here is BATCHED. The natural shape of this page is one query per client
 * per signal, which at thirteen clients is dozens of round trips on every load. §42.13
 * records the same mistake shipping in the Care HQ tile, which fired a pair of queries
 * per row and pulled a hundred conversation rows purely to count them. Three grouped
 * queries serve the whole board here.
 *
 * ⚠️ This loader used to also read Care's awaiting-reply queue and a per-client blocker
 * count. Both existed ONLY to feed a derived status the page no longer shows, so they
 * were removed rather than left running — a query whose result nothing renders is a
 * cost with no reader. If either number is ever wanted here, bring it back as a FIGURE
 * beside the others, not as a colour or a verdict.
 *
 * ## Scoping
 *
 * The client set comes from `listDerivedClients`, which applies the `clients.viewFinancials`
 * gate but NOT the viewer's client scoping: that function takes no user. So this loader
 * filters to `assignedClientIds` itself when the viewer can't see every client, exactly as
 * `GET /api/clients` does (§430: it used to trust a comment saying the list did it, and a
 * restricted developer saw every client here). The board must not become a way around
 * scoping that every other Portal surface applies.
 */
import { prisma } from "@/lib/prisma";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { canSeeAllClients, canViewClientFinancials } from "@/server/auth/effective-user";
import { computeDistinctDevCount } from "@/server/client-metrics";
import { listDerivedClients } from "@/server/clients";
import { buildSummaryBoard, type SummaryClientInput } from "@/lib/client-summary";
import { requestWorkspaceId } from "@/server/workspaces/scope";
import { assignedClientIds } from "@/server/tasks";

const WINDOW_DAYS = 7;

export interface ClientSummaryBoard extends ReturnType<typeof buildSummaryBoard> {
  /** Distinct people across the visible clients — never a sum of per-client counts. */
  devTotal: number;
  generatedAt: string;
}

/** Per-client task movement, in ONE pass rather than one query per client. */
async function taskMovement(clientIds: string[], since: Date) {
  if (clientIds.length === 0) return new Map<string, { delivered: number; inFlight: number; planned: number }>();
  const rows = await prisma.task.findMany({
    where: { clientId: { in: clientIds }, parentId: null, archivedAt: null },
    select: { clientId: true, status: true, startedAt: true, completedAt: true },
  });
  const out = new Map<string, { delivered: number; inFlight: number; planned: number }>();
  for (const id of clientIds) out.set(id, { delivered: 0, inFlight: 0, planned: 0 });
  for (const t of rows) {
    if (!t.clientId) continue;
    const bucket = out.get(t.clientId);
    if (!bucket) continue;
    // ⚠️ Same rule as RoundUp: `status` decides WHETHER, the stamp only says WHEN. A
    // DONE task with no completedAt is delivered — just not in this week's figure.
    if (t.status === "DONE") {
      if (t.completedAt && t.completedAt >= since) bucket.delivered += 1;
    } else if (t.startedAt) {
      bucket.inFlight += 1;
    } else {
      bucket.planned += 1;
    }
  }
  return out;
}

export async function loadClientSummaryBoard(
  user: EffectiveUser | null,
  now = new Date(),
): Promise<ClientSummaryBoard> {
  const workspaceId = await requestWorkspaceId(user);
  const listed = await listDerivedClients(workspaceId, {
    status: "ACTIVE",
    includePulse: true,
    includeFinancials: user ? canViewClientFinancials(user) : false,
  });
  // §430: the same client scoping as GET /api/clients. Null user = trusted server caller.
  let clients = listed.clients;
  if (user && !canSeeAllClients(user)) {
    const allowed = new Set(await assignedClientIds(user));
    clients = clients.filter((c) => allowed.has(c.id));
  }
  const ids = clients.map((c) => c.id);
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);

  const [movement, flags, updates] = await Promise.all([
    taskMovement(ids, since),
    prisma.workspaceClient.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        summaryNote: true,
        summaryDetail: true,
        summaryNoteAt: true,
        summaryHidden: true,
        weekSummary: true,
        weekSummaryAt: true,
        weekSummaryTasks: true,
      },
    }),
    // §394: each client's newest weekly update, in one query (`distinct` keeps the first row
    // per wiki in publishedAt order). Only the subject and date are read: never the body.
    ids.length
      ? prisma.wikiWeeklyUpdate.findMany({
          where: { archivedAt: null, wiki: { clientId: { in: ids } } },
          orderBy: [{ wikiId: "asc" }, { publishedAt: "desc" }],
          distinct: ["wikiId"],
          select: { subject: true, publishedAt: true, wiki: { select: { clientId: true } } },
        })
      : Promise.resolve([]),
  ]);
  const updateByClient = new Map(updates.map((u) => [u.wiki.clientId, u]));

  const flagById = new Map(flags.map((f) => [f.id, f]));
  const inputs: SummaryClientInput[] = clients.map((c) => {
    const m = movement.get(c.id) ?? { delivered: 0, inFlight: 0, planned: 0 };
    const f = flagById.get(c.id);
    return {
      id: c.id,
      slug: c.slug,
      name: c.name,
      hidden: f?.summaryHidden ?? false,
      devCount: c.devCount,
      deliveredThisWeek: m.delivered,
      inFlight: m.inFlight,
      planned: m.planned,
      note: f?.summaryNote ?? null,
      detail: f?.summaryDetail ?? null,
      noteAt: f?.summaryNoteAt?.toISOString() ?? null,
      latestUpdate: updateByClient.has(c.id)
        ? {
            subject: updateByClient.get(c.id)!.subject,
            publishedAt: updateByClient.get(c.id)!.publishedAt.toISOString(),
          }
        : null,
      // §395: Dispatch's Friday summary, written by the client-week-summary cron.
      weekSummary: f?.weekSummaryAt
        ? { text: f.weekSummary ?? null, at: f.weekSummaryAt.toISOString(), tasks: f.weekSummaryTasks ?? 0 }
        : null,
    };
  });

  const board = buildSummaryBoard(inputs, now);
  // Counted over the VISIBLE clients only, so the figure agrees with the cards below it.
  const devTotal = await computeDistinctDevCount(
    workspaceId,
    board.cards.map((c) => c.id),
  );
  return { ...board, devTotal, generatedAt: now.toISOString() };
}

/**
 * Apply one edit to a client's summary card.
 *
 * ⚠️ Scoped to the workspace via `updateMany`, not `update({ where: { id } })`. The id
 * arrives from the browser, and a bare id-keyed update would let a caller who passes
 * `canManageClients` write a row belonging to any workspace — `updateClientRecord`
 * keys on `workspaceId_slug` for the same reason. A miss updates NOTHING and is
 * reported as a miss rather than silently succeeding.
 */
async function updateSummaryFields(
  workspaceId: string,
  clientId: string,
  data: { summaryNote?: string | null; summaryNoteAt?: Date | null; summaryHidden?: boolean },
): Promise<boolean> {
  const { count } = await prisma.workspaceClient.updateMany({
    where: { id: clientId, workspaceId },
    data,
  });
  return count > 0;
}

/**
 * Write the summary line and/or the fuller update.
 *
 * ⚠️ The stamp moves with the text and is never set by hand — an age that can be
 * edited independently of its content is worse than no age at all. It is cleared only
 * when BOTH fields are empty, because it means "when did anyone last write about this
 * client", not "when was this particular box last touched".
 */
export function setClientSummaryNote(
  workspaceId: string,
  clientId: string,
  next: { note?: string | null; detail?: string | null },
  current: { note: string | null; detail: string | null },
): Promise<boolean> {
  const note = next.note === undefined ? current.note : next.note;
  const detail = next.detail === undefined ? current.detail : next.detail;
  const data: { summaryNote?: string | null; summaryDetail?: string | null; summaryNoteAt: Date | null } =
    { summaryNoteAt: note || detail ? new Date() : null };
  if (next.note !== undefined) data.summaryNote = next.note;
  if (next.detail !== undefined) data.summaryDetail = next.detail;
  return updateSummaryFields(workspaceId, clientId, data);
}

/** The stored prose, so a partial write can preserve the field it does not touch. */
export async function getClientSummaryText(workspaceId: string, clientId: string) {
  const row = await prisma.workspaceClient.findFirst({
    where: { id: clientId, workspaceId },
    select: { summaryNote: true, summaryDetail: true },
  });
  return { note: row?.summaryNote ?? null, detail: row?.summaryDetail ?? null };
}

export function setClientSummaryHidden(workspaceId: string, clientId: string, hidden: boolean): Promise<boolean> {
  return updateSummaryFields(workspaceId, clientId, { summaryHidden: hidden });
}
