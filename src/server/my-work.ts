/**
 * My work (§282): a person's own to-dos and lists.
 *
 * ⚠️ PRIVATE TO THEIR OWNER. Every query here is scoped to `userId` AND `workspaceId`, and a
 * write that misses (someone else's id, another business's id) touches nothing and reads as a
 * 404, never a 403, so an id can't be probed. Nobody else sees these: not an admin, not a
 * Super Admin previewing as the person (refused outright below), not Dispatch for anyone but
 * the owner, and never a client.
 *
 * These are deliberately not `Task` rows. A Task belongs to a client and feeds its board,
 * wiki, Timeline, budget, Dispatch and the daily Slack update; see the model's comment in
 * prisma/schema.prisma.
 *
 * Foundry for Mac's to-do list is My work too (§370): the Commitments routes call the "Mac"
 * functions at the bottom of this file, which keep the Mac's API as it was and translate through
 * src/lib/my-work/mac-todo.ts. Same owner, same scope, same rules.
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ForbiddenError, NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { isExternalRole } from "@/types/auth";
import type { MyWorkItemDTO, MyWorkListDTO, MyWorkSnapshot, MyWorkStatus } from "@/types/my-work";
import type { CommitmentDTO, CommitmentListDTO } from "@/types/commitments";
import { isRepeat, nextOccurrence, type Repeat } from "@/lib/my-work/repeat";
import { parseQuickAdd } from "@/lib/my-work/quick-add";
import { MAX_LISTS_PER_PERSON, MOVED_TO_MY_WORK, type ListColor } from "@/lib/commitments";
import {
  EMPTY_ROW,
  extrasAfterWebEdit,
  myWorkRowFromCommitment,
  planMacWrite,
  readExtras,
  readListExtras,
  toCommitmentDTO,
  toCommitmentListDTO,
  type MacListExtras,
  type MacTodoInput,
} from "@/lib/my-work/mac-todo";

/** Done items stay visible (under "Completed") for this long, then drop out of the snapshot. */
export const MY_WORK_DONE_DAYS = 14;
/** A ceiling, not a target: a personal list this long is a sign something is wrong. */
const MAX_ITEMS = 1000;

/** My work is for Gitwork's own people, and only ever as yourself. */
export function assertCanUseMyWork(user: EffectiveUser): void {
  if (isExternalRole(user.role)) throw new ForbiddenError("My work is for your own team.");
  if (user.previewedBy) {
    throw new ForbiddenError("Someone's own list is private, so it isn't shown while viewing as them.");
  }
}

type ItemRow = {
  id: string;
  title: string;
  note: string | null;
  listId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  repeat: string | null;
  status: string;
  orderKey: number;
  completedAt: Date | null;
  source: string;
  createdAt: Date;
};

function asStatus(s: string): MyWorkStatus {
  return s === "DOING" || s === "DONE" ? s : "TODO";
}

export function itemToDTO(r: ItemRow): MyWorkItemDTO {
  return {
    id: r.id,
    title: r.title,
    note: r.note,
    listId: r.listId,
    dueDate: r.dueDate,
    dueTime: r.dueDate ? r.dueTime : null,
    repeat: isRepeat(r.repeat) ? r.repeat : null,
    status: asStatus(r.status),
    orderKey: r.orderKey,
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    source: r.source === "SLACK" || r.source === "DESK" || r.source === "COMMITMENT" ? r.source : "MANUAL",
    createdAt: r.createdAt.toISOString(),
  };
}

function listToDTO(l: { id: string; name: string; orderKey: number }): MyWorkListDTO {
  return { id: l.id, name: l.name, orderKey: l.orderKey };
}

/** The scope every read and write uses. One place, so it can't be forgotten on one path. */
function own(user: EffectiveUser) {
  return { userId: user.id, workspaceId: user.workspaceId };
}

/**
 * The Desk clipboard and Slack's `/desk` used to write `DeskReminder` rows; they are My work now.
 * Anything still open there (an older iOS build still writes them) moves into the Inbox the next
 * time My work loads, once: the reminder is deleted in the same transaction.
 */
async function carryOverDeskReminders(user: EffectiveUser): Promise<void> {
  const open = await prisma.deskReminder.findMany({
    where: { ...own(user), done: false },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  if (open.length === 0) return;
  await prisma.$transaction([
    prisma.myWorkItem.createMany({
      data: open.map((r, i) => ({
        ...own(user),
        title: r.body.slice(0, 500),
        source: r.source === "SLACK" ? "SLACK" : "DESK",
        orderKey: r.createdAt.getTime() + i,
        createdAt: r.createdAt,
      })),
    }),
    prisma.deskReminder.deleteMany({ where: { ...own(user), id: { in: open.map((r) => r.id) } } }),
  ]);
}

export async function loadMyWork(user: EffectiveUser, now = new Date()): Promise<MyWorkSnapshot> {
  assertCanUseMyWork(user);
  await carryOverDeskReminders(user);
  await carryOverCommitmentTodos(user);
  const doneSince = new Date(now.getTime() - MY_WORK_DONE_DAYS * 86_400_000);
  const [items, lists] = await Promise.all([
    prisma.myWorkItem.findMany({
      where: { ...own(user), OR: [{ status: { not: "DONE" } }, { completedAt: { gte: doneSince } }] },
      orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
      take: MAX_ITEMS,
    }),
    prisma.myWorkList.findMany({ where: own(user), orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }] }),
  ]);
  return { items: items.map(itemToDTO), lists: lists.map(listToDTO) };
}

/** A list id from the caller must be one of THEIR lists; anything else is "not found". */
async function assertOwnList(user: EffectiveUser, listId: string | null | undefined): Promise<void> {
  if (!listId) return;
  const found = await prisma.myWorkList.count({ where: { id: listId, ...own(user) } });
  if (found === 0) throw new NotFoundError("That list doesn't exist.");
}

export async function createMyWorkItem(
  user: EffectiveUser,
  input: { title: string; note?: string; listId?: string | null; dueDate?: string | null; dueTime?: string | null; repeat?: Repeat | null },
  source: "MANUAL" | "DESK" | "SLACK" = "MANUAL",
): Promise<MyWorkItemDTO> {
  assertCanUseMyWork(user);
  await assertOwnList(user, input.listId);
  const dueDate = input.dueDate ?? null;
  const row = await prisma.myWorkItem.create({
    data: {
      ...own(user),
      title: input.title.trim(),
      note: input.note?.trim() ? input.note : null,
      listId: input.listId ?? null,
      dueDate,
      dueTime: dueDate ? input.dueTime ?? null : null,
      repeat: dueDate ? input.repeat ?? null : null,
      // New items go to the bottom of wherever they land.
      orderKey: Date.now(),
      source,
    },
  });
  return itemToDTO(row);
}

/**
 * A commitment Foundry found in the person's own messages, accepted into My work (§365). My work
 * is the one to-do list; Commitments finds things and suggests them. The commitment is marked
 * done with a note saying where it went, so it isn't on two lists at once, and the to-do keeps
 * the quote and the link to where it was said.
 *
 * Only the caller's own commitment, in their own business, not already done: anything else reads
 * as not found. A dismissed one can still be taken (that's Undo on a dismissal).
 */
export async function createMyWorkItemFromCommitment(user: EffectiveUser, commitmentId: string): Promise<MyWorkItemDTO> {
  assertCanUseMyWork(user);
  const c = await prisma.commitment.findFirst({
    where: { id: commitmentId, userId: user.id, workspaceId: user.workspaceId, state: { not: "done" } },
  });
  if (!c) throw new NotFoundError("That suggestion has already been dealt with.");
  const note = commitmentNote(c);
  // What Foundry for Mac shows for it: where it was said, the quote, who to (§370).
  const { extras } = myWorkRowFromCommitment({ ...c, state: "open", listId: null }, new Set());
  const [row] = await prisma.$transaction([
    prisma.myWorkItem.create({
      data: {
        ...own(user),
        // The commitment's own id, so Foundry for Mac's copy of it still matches (§370).
        id: c.id,
        title: c.title,
        note,
        // Commitments keep their dates as UTC days (see groupCommitments), so this matches.
        dueDate: c.dueAt ? c.dueAt.toISOString().slice(0, 10) : null,
        orderKey: Date.now(),
        source: "COMMITMENT",
        extras: jsonOrNull(extras),
      },
    }),
    prisma.commitment.update({
      where: { id: c.id },
      data: { state: "done", doneAt: new Date(), snoozedUntil: null, reason: MOVED_TO_MY_WORK },
    }),
  ]);
  return itemToDTO(row);
}

/** Written on a commitment that was accepted into My work (defined in src/lib/commitments.ts). */
export { MOVED_TO_MY_WORK };

/** The to-do's note: what was said, to whom, and where. Exported for tests. */
export function commitmentNote(c: {
  notes: string | null;
  quote: string | null;
  counterpart: string | null;
  evidenceLabel: string | null;
  evidenceUrl: string | null;
}): string | null {
  const lines = [
    c.notes?.trim() || null,
    c.quote ? `“${c.quote}”${c.counterpart ? ` (to ${c.counterpart})` : ""}` : c.counterpart ? `To ${c.counterpart}` : null,
    c.evidenceUrl ? `${c.evidenceLabel?.trim() || "Where it was said"}: ${c.evidenceUrl}` : null,
  ].filter((l): l is string => Boolean(l));
  return lines.length ? lines.join("\n\n") : null;
}

export async function updateMyWorkItem(
  user: EffectiveUser,
  id: string,
  input: {
    title?: string;
    note?: string | null;
    listId?: string | null;
    dueDate?: string | null;
    dueTime?: string | null;
    status?: MyWorkStatus;
    orderKey?: number;
    repeat?: Repeat | null;
    /** The owner's own calendar day ("YYYY-MM-DD"), for placing a repeat's next one. */
    today?: string;
  },
  now = new Date(),
): Promise<MyWorkItemDTO> {
  assertCanUseMyWork(user);
  if (input.listId !== undefined) await assertOwnList(user, input.listId);
  const data: Record<string, unknown> = {};
  if (input.title !== undefined) data.title = input.title.trim();
  if (input.note !== undefined) data.note = input.note && input.note.trim() ? input.note : null;
  if (input.listId !== undefined) data.listId = input.listId;
  if (input.dueDate !== undefined) {
    data.dueDate = input.dueDate;
    // A time (or a repeat) without a day means nothing, so taking the day away takes them too.
    if (input.dueDate === null) {
      data.dueTime = null;
      data.repeat = null;
    }
  }
  if (input.repeat !== undefined && input.dueDate !== null) data.repeat = input.repeat;
  if (input.dueTime !== undefined) data.dueTime = input.dueTime;
  if (input.orderKey !== undefined) data.orderKey = input.orderKey;
  if (input.status !== undefined) {
    data.status = input.status;
    data.completedAt = input.status === "DONE" ? now : null;
  }
  // A to-do from Foundry for Mac carries extras (§370): a web edit to its day, time, repeat or
  // state updates the Mac's copy of them, and ticking one off with a Mac repeat rule adds the
  // next one the Mac's way.
  const touchesExtras = input.dueDate !== undefined || input.dueTime !== undefined || input.repeat !== undefined || input.status !== undefined;
  if (touchesExtras) {
    const before = await prisma.myWorkItem.findFirst({ where: { id, ...own(user) } });
    if (!before) throw new NotFoundError("That item doesn't exist.");
    if (input.status === "DONE" && before.status !== "DONE" && readExtras(before.extras).recurrence) {
      return (await completeMacTodo(user, before, now)).item;
    }
    const resultingRepeat = (data.repeat !== undefined ? data.repeat : before.repeat) as string | null;
    const extras = extrasAfterWebEdit(before.extras, input, data.dueDate === null ? null : resultingRepeat);
    if (extras !== undefined) data.extras = extras ?? Prisma.DbNull;
  }
  // Ticking off a repeating one: this one is done, the next one goes on the list, and the
  // repeat moves to it (so un-ticking this one can't make a second "next").
  if (input.status === "DONE") {
    const before = await prisma.myWorkItem.findFirst({ where: { id, ...own(user) } });
    if (!before) throw new NotFoundError("That item doesn't exist.");
    if (before.status !== "DONE" && before.dueDate && isRepeat(before.repeat)) {
      const today = input.today ?? now.toISOString().slice(0, 10);
      const next = nextOccurrence(before.dueDate, before.repeat, today);
      data.repeat = null;
      await prisma.$transaction(async (tx) => {
        // Only the tick that actually moves it to DONE makes the next one: two ticks at once
        // (a double click, web and Mac together) both read "not done" above, and without the
        // status condition both would add a next occurrence.
        const ticked = await tx.myWorkItem.updateMany({
          where: { id, ...own(user), status: { not: "DONE" } },
          data,
        });
        if (ticked.count !== 1) return;
        await tx.myWorkItem.create({
          data: {
            ...own(user),
            title: before.title,
            note: before.note,
            listId: before.listId,
            dueDate: next,
            dueTime: before.dueTime,
            repeat: before.repeat,
            orderKey: before.orderKey,
            source: before.source,
          },
        });
      });
      const row = await prisma.myWorkItem.findFirstOrThrow({ where: { id, ...own(user) } });
      return itemToDTO(row);
    }
  }
  // updateMany so a miss (not yours, not this business) changes nothing and says "not found".
  const res = await prisma.myWorkItem.updateMany({ where: { id, ...own(user) }, data });
  if (res.count === 0) throw new NotFoundError("That item doesn't exist.");
  const row = await prisma.myWorkItem.findFirstOrThrow({ where: { id, ...own(user) } });
  return itemToDTO(row);
}

/**
 * Slack's `/desk` (src/server/slack/commands.ts): a to-do for a teammate, or for yourself. No
 * EffectiveUser here, the slash command has already matched the Slack account to a member. The
 * text is read like the quick add, so "/desk @harry chase the DPA fri" lands on Friday; with no
 * day it goes in the Inbox. `today` is the recipient's own calendar day.
 */
export async function createMyWorkItemFromSlack(args: {
  workspaceId: string;
  userId: string;
  text: string;
  today: string;
}): Promise<MyWorkItemDTO> {
  const lists = await prisma.myWorkList.findMany({
    where: { workspaceId: args.workspaceId, userId: args.userId },
    select: { id: true, name: true },
  });
  const parsed = parseQuickAdd(args.text, { today: args.today, lists });
  const row = await prisma.myWorkItem.create({
    data: {
      workspaceId: args.workspaceId,
      userId: args.userId,
      title: parsed.title.slice(0, 500),
      dueDate: parsed.dueDate,
      dueTime: parsed.dueDate ? parsed.dueTime : null,
      listId: parsed.listId,
      orderKey: Date.now(),
      source: "SLACK",
    },
  });
  return itemToDTO(row);
}

export async function deleteMyWorkItem(user: EffectiveUser, id: string): Promise<void> {
  assertCanUseMyWork(user);
  const res = await prisma.myWorkItem.deleteMany({ where: { id, ...own(user) } });
  if (res.count === 0) throw new NotFoundError("That item doesn't exist.");
}

export async function createMyWorkList(user: EffectiveUser, name: string): Promise<MyWorkListDTO> {
  assertCanUseMyWork(user);
  const row = await prisma.myWorkList.create({ data: { ...own(user), name: name.trim(), orderKey: Date.now() } });
  return listToDTO(row);
}

export async function renameMyWorkList(user: EffectiveUser, id: string, name: string): Promise<MyWorkListDTO> {
  assertCanUseMyWork(user);
  const res = await prisma.myWorkList.updateMany({ where: { id, ...own(user) }, data: { name: name.trim() } });
  if (res.count === 0) throw new NotFoundError("That list doesn't exist.");
  const row = await prisma.myWorkList.findFirstOrThrow({ where: { id, ...own(user) } });
  return listToDTO(row);
}

/** Deleting a list keeps its items: they move to the Inbox (the relation is SetNull). */
export async function deleteMyWorkList(user: EffectiveUser, id: string): Promise<void> {
  assertCanUseMyWork(user);
  const res = await prisma.myWorkList.deleteMany({ where: { id, ...own(user) } });
  if (res.count === 0) throw new NotFoundError("That list doesn't exist.");
}

// ── Foundry for Mac (§370) ─────────────────────────────────────────────────────────────────
//
// The Mac app's to-do list, through the Commitments routes. Every function here is the owner's
// own, scoped like everything above, and refuses a guest and a "view as" preview.

/**
 * Whether this caller's Commitments to-dos are My work. Not for a guest (who has no My work) or
 * a "view as" preview: those keep Commitments' own tables, so the routes still answer them as
 * they always did.
 */
export function usesMyWork(user: EffectiveUser): boolean {
  return !isExternalRole(user.role) && !user.previewedBy;
}

/** A to-do Foundry for Mac sent that breaks a rule (a bad date, too many tags): a 400. */
export class MacTodoError extends Error {
  status = 400;
}

function unwrap<T>(result: { value: T } | { error: string }): T {
  if ("error" in result) throw new MacTodoError(result.error);
  return result.value;
}

/** Done and dismissed to-dos stay in the Mac's list this long, as Commitments' did. */
const MAC_DONE_DAYS = 14;
/** At most this many commitments move per read; the next read moves the rest. */
const MOVE_BATCH = 500;

const jsonOrNull = (x: object | null) => (x ? (x as Prisma.InputJsonValue) : Prisma.DbNull);

/**
 * The one-off move (§370): the person's Commitments to-do list becomes their My work, once, the
 * first time either is read. Each list and to-do keeps its id, so Foundry for Mac's copy still
 * matches; a list is archived on the Commitments side and a to-do is marked "Moved to My work.",
 * so neither moves twice, and a to-do that came from a suggestion is still recognised by the
 * next read of the person's messages. Idempotent: a re-run, or two at once, skips what's there.
 *
 * Moves: open to-dos, done ones, and dismissed ones typed by hand. Suggestions, and suggestions
 * dismissed, stay in Commitments, where they belong.
 */
export async function carryOverCommitmentTodos(user: EffectiveUser, now = new Date()): Promise<void> {
  const [lists, todos] = await Promise.all([
    prisma.commitmentList.findMany({ where: { ...own(user), archivedAt: null }, take: MAX_LISTS_PER_PERSON }),
    prisma.commitment.findMany({
      where: {
        ...own(user),
        OR: [
          { state: "open" },
          { state: "done", OR: [{ reason: null }, { reason: { not: MOVED_TO_MY_WORK } }] },
          { state: "dismissed", source: "manual" },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: MOVE_BATCH,
    }),
  ]);
  if (lists.length === 0 && todos.length === 0) return;
  const existing = await prisma.myWorkList.findMany({ where: own(user), select: { id: true } });
  const listIds = new Set([...existing.map((l) => l.id), ...lists.map((l) => l.id)]);
  const look = (l: { color: string | null; symbol: string | null; area: string | null }): MacListExtras | null => {
    const x: MacListExtras = {};
    if (l.color) x.color = l.color;
    if (l.symbol) x.symbol = l.symbol;
    if (l.area) x.area = l.area;
    return Object.keys(x).length ? x : null;
  };
  await prisma.$transaction([
    prisma.myWorkList.createMany({
      data: lists.map((l) => ({ ...own(user), id: l.id, name: l.name, orderKey: l.orderKey, extras: jsonOrNull(look(l)), createdAt: l.createdAt })),
      skipDuplicates: true,
    }),
    prisma.commitmentList.updateMany({ where: { ...own(user), id: { in: lists.map((l) => l.id) } }, data: { archivedAt: now } }),
    prisma.myWorkItem.createMany({
      data: todos.map((c) => {
        const row = myWorkRowFromCommitment(c, listIds);
        return { ...own(user), ...row, extras: jsonOrNull(row.extras) };
      }),
      skipDuplicates: true,
    }),
    prisma.commitment.updateMany({
      where: { ...own(user), id: { in: todos.map((c) => c.id) } },
      data: { state: "done", reason: MOVED_TO_MY_WORK, snoozedUntil: null },
    }),
  ]);
}

/** Which of these ids are the caller's own My work to-dos. */
export async function myMacTodoIds(user: EffectiveUser, ids: string[]): Promise<Set<string>> {
  assertCanUseMyWork(user);
  if (ids.length === 0) return new Set();
  const rows = await prisma.myWorkItem.findMany({ where: { ...own(user), id: { in: ids } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** Every to-do in My work, as the Mac sees it: not done, or done or dismissed in the last 14 days. */
export async function listMacTodos(user: EffectiveUser, now = new Date()): Promise<CommitmentDTO[]> {
  assertCanUseMyWork(user);
  const since = new Date(now.getTime() - MAC_DONE_DAYS * 86_400_000);
  const rows = await prisma.myWorkItem.findMany({
    where: { ...own(user), OR: [{ status: { not: "DONE" } }, { completedAt: { gte: since } }] },
    orderBy: [{ orderKey: "asc" }, { createdAt: "desc" }],
    take: MAX_ITEMS,
  });
  return rows.map(toCommitmentDTO);
}

/** A list id from the Mac must be one of the caller's own lists. */
async function assertOwnMacList(user: EffectiveUser, listId: string | null | undefined): Promise<void> {
  if (!listId) return;
  const found = await prisma.myWorkList.count({ where: { id: listId, ...own(user) } });
  if (found === 0) throw new MacTodoError("That list isn't one of yours.");
}

export async function createMacTodo(user: EffectiveUser, input: MacTodoInput, now = new Date()): Promise<CommitmentDTO> {
  assertCanUseMyWork(user);
  const plan = unwrap(planMacWrite(EMPTY_ROW, input, { create: true, now, newId: randomUUID }));
  await assertOwnMacList(user, plan.columns.listId);
  const row = await prisma.myWorkItem.create({
    data: {
      ...own(user),
      title: plan.columns.title!,
      note: plan.columns.note ?? null,
      listId: plan.columns.listId ?? null,
      dueDate: plan.columns.dueDate ?? null,
      dueTime: null,
      repeat: plan.columns.repeat ?? null,
      status: "TODO",
      // As Commitments did: 0 unless the Mac says, and the newest first among equals.
      orderKey: plan.columns.orderKey ?? 0,
      source: "MANUAL",
      extras: jsonOrNull(plan.extras),
    },
  });
  return toCommitmentDTO(row);
}

type ItemRecord = Prisma.MyWorkItemGetPayload<object>;

/** Writes a plan to a row, and its next occurrence when it has one, in one transaction. */
async function applyMacPlan(
  user: EffectiveUser,
  row: ItemRecord,
  plan: ReturnType<typeof planMacWrite> extends { value: infer V } | { error: string } ? V : never,
): Promise<{ commitment: CommitmentDTO; next: CommitmentDTO | null; item: MyWorkItemDTO }> {
  await assertOwnMacList(user, plan.columns.listId);
  const data = { ...plan.columns, extras: jsonOrNull(plan.extras) };
  let next: ItemRecord | null = null;
  if (plan.next) {
    const planNext = plan.next;
    next = await prisma.$transaction(async (tx) => {
      // Only the write that actually completes it adds the next one (§430): two completions at
      // once (a double click, web and Mac together) both read the row as it was, so the update
      // is conditional on that row being unchanged. Status first, which settles open → done;
      // updatedAt too, because dismissed → done starts from a row that is already DONE.
      const ticked = await tx.myWorkItem.updateMany({
        where: { id: row.id, ...own(user), status: row.status, updatedAt: row.updatedAt },
        data,
      });
      if (ticked.count !== 1) return null;
      return tx.myWorkItem.create({
        data: { ...own(user), ...planNext.columns, dueTime: null, status: "TODO", source: "MANUAL", extras: jsonOrNull(planNext.extras) },
      });
    });
  } else {
    const res = await prisma.myWorkItem.updateMany({ where: { id: row.id, ...own(user) }, data });
    if (res.count === 0) throw new NotFoundError("Commitment not found.");
  }
  const updated = await prisma.myWorkItem.findFirstOrThrow({ where: { id: row.id, ...own(user) } });
  return { commitment: toCommitmentDTO(updated), next: next ? toCommitmentDTO(next) : null, item: itemToDTO(updated) };
}

/** Ticked off on the web with a Mac repeat rule: done, and the next one the Mac's way. */
async function completeMacTodo(user: EffectiveUser, row: ItemRecord, now: Date) {
  const plan = unwrap(planMacWrite(row, { state: "done" }, { create: false, now, newId: randomUUID }));
  return applyMacPlan(user, row, plan);
}

export async function updateMacTodo(
  user: EffectiveUser,
  id: string,
  input: MacTodoInput,
  now = new Date(),
): Promise<{ commitment: CommitmentDTO; next: CommitmentDTO | null }> {
  assertCanUseMyWork(user);
  const row = await prisma.myWorkItem.findFirst({ where: { id, ...own(user) } });
  if (!row) throw new NotFoundError("Commitment not found.");
  const plan = unwrap(planMacWrite(row, input, { create: false, now, newId: randomUUID }));
  const { commitment, next } = await applyMacPlan(user, row, plan);
  return { commitment, next };
}

/**
 * A suggestion accepted from the Mac (`PATCH { state: "open" }`, or straight to done): it becomes a
 * My work to-do with the suggestion's own id, keeping its quote, source and evidence for the Mac,
 * and the suggestion is marked moved. Null when it isn't the caller's open or dismissed suggestion,
 * so the route falls back to Commitments' own rules.
 */
export async function acceptCommitmentAsMacTodo(
  user: EffectiveUser,
  commitmentId: string,
  input: MacTodoInput,
  now = new Date(),
): Promise<{ commitment: CommitmentDTO; next: CommitmentDTO | null } | null> {
  assertCanUseMyWork(user);
  const c = await prisma.commitment.findFirst({
    where: { id: commitmentId, ...own(user), state: { in: ["suggested", "dismissed"] } },
  });
  if (!c) return null;
  const lists = await prisma.myWorkList.findMany({ where: own(user), select: { id: true } });
  const base = myWorkRowFromCommitment({ ...c, state: "open" }, new Set(lists.map((l) => l.id)));
  const plan = unwrap(
    planMacWrite({ ...base, completedAt: null }, { ...input, state: input.state ?? "open" }, { create: false, now, newId: randomUUID }),
  );
  await assertOwnMacList(user, plan.columns.listId);
  // The suggestion's own extras are already folded into the plan's.
  const [created, , next] = await prisma.$transaction([
    prisma.myWorkItem.create({ data: { ...own(user), ...base, ...plan.columns, extras: jsonOrNull(plan.extras) } }),
    prisma.commitment.update({ where: { id: c.id }, data: { state: "done", doneAt: now, snoozedUntil: null, reason: MOVED_TO_MY_WORK } }),
    ...(plan.next
      ? [
          prisma.myWorkItem.create({
            data: { ...own(user), ...plan.next.columns, dueTime: null, status: "TODO", source: "MANUAL", extras: jsonOrNull(plan.next.extras) },
          }),
        ]
      : []),
  ]);
  return { commitment: toCommitmentDTO(created as ItemRecord), next: next ? toCommitmentDTO(next as ItemRecord) : null };
}

/** Only a to-do typed by hand is deleted, as before: one from a suggestion is dismissed instead. */
export async function deleteMacTodo(user: EffectiveUser, id: string): Promise<void> {
  assertCanUseMyWork(user);
  const row = await prisma.myWorkItem.findFirst({ where: { id, ...own(user) }, select: { id: true, extras: true } });
  if (!row) throw new NotFoundError("Commitment not found.");
  const source = readExtras(row.extras).source;
  if (source && source !== "manual") {
    throw new MacTodoError("Suggested commitments are dismissed, not deleted, so they aren't suggested again.");
  }
  await prisma.myWorkItem.deleteMany({ where: { id: row.id, ...own(user) } });
}

/** Sets each to-do's order, in one transaction. The route has checked every id is the caller's. */
export async function reorderMacTodos(user: EffectiveUser, order: Array<{ id: string; orderKey: number }>): Promise<void> {
  assertCanUseMyWork(user);
  if (order.length === 0) return;
  await prisma.$transaction(
    order.map((o) => prisma.myWorkItem.updateMany({ where: { id: o.id, ...own(user) }, data: { orderKey: o.orderKey } })),
  );
}

// Lists, as the Mac sees them: My work's lists, with the Mac's colour, symbol and area.

export interface MacListInput {
  name?: string;
  color?: ListColor | null;
  symbol?: string | null;
  area?: string | null;
  orderKey?: number;
}

function listExtrasAfter(stored: unknown, input: MacListInput): MacListExtras | null {
  const x = readListExtras(stored);
  if (input.color !== undefined) x.color = input.color ?? undefined;
  if (input.symbol !== undefined) x.symbol = input.symbol?.trim() || undefined;
  if (input.area !== undefined) x.area = input.area?.trim() || undefined;
  const out = Object.fromEntries(Object.entries(x).filter(([, v]) => v)) as MacListExtras;
  return Object.keys(out).length ? out : null;
}

export async function listMacLists(user: EffectiveUser): Promise<CommitmentListDTO[]> {
  assertCanUseMyWork(user);
  const rows = await prisma.myWorkList.findMany({
    where: own(user),
    orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
    take: MAX_LISTS_PER_PERSON,
  });
  return rows.map(toCommitmentListDTO);
}

export async function createMacList(user: EffectiveUser, input: MacListInput & { name: string }): Promise<CommitmentListDTO> {
  assertCanUseMyWork(user);
  const count = await prisma.myWorkList.count({ where: own(user) });
  if (count >= MAX_LISTS_PER_PERSON) throw new MacTodoError(`You can have at most ${MAX_LISTS_PER_PERSON} lists.`);
  const name = input.name.trim();
  if (!name) throw new MacTodoError("A list needs a name.");
  if (input.orderKey !== undefined && !Number.isFinite(input.orderKey)) throw new MacTodoError("That order isn't a valid number.");
  const row = await prisma.myWorkList.create({
    data: { ...own(user), name, orderKey: input.orderKey ?? 0, extras: jsonOrNull(listExtrasAfter(null, input)) },
  });
  return toCommitmentListDTO(row);
}

export async function updateMacList(user: EffectiveUser, id: string, input: MacListInput): Promise<CommitmentListDTO> {
  assertCanUseMyWork(user);
  const row = await prisma.myWorkList.findFirst({ where: { id, ...own(user) } });
  if (!row) throw new NotFoundError("List not found.");
  const data: Prisma.MyWorkListUpdateManyMutationInput = { extras: jsonOrNull(listExtrasAfter(row.extras, input)) };
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new MacTodoError("A list needs a name.");
    data.name = name;
  }
  if (input.orderKey !== undefined) {
    if (!Number.isFinite(input.orderKey)) throw new MacTodoError("That order isn't a valid number.");
    data.orderKey = input.orderKey;
  }
  await prisma.myWorkList.updateMany({ where: { id: row.id, ...own(user) }, data });
  return toCommitmentListDTO(await prisma.myWorkList.findFirstOrThrow({ where: { id: row.id, ...own(user) } }));
}

/** Deleting a list from the Mac deletes it in My work; its to-dos stay, with no list, as before. */
export async function deleteMacList(user: EffectiveUser, id: string): Promise<void> {
  assertCanUseMyWork(user);
  const res = await prisma.myWorkList.deleteMany({ where: { id, ...own(user) } });
  if (res.count === 0) throw new NotFoundError("List not found.");
}

