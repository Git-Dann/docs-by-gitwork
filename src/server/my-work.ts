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
 */

import { prisma } from "@/lib/prisma";
import { ForbiddenError, NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { isExternalRole } from "@/types/auth";
import type { MyWorkItemDTO, MyWorkListDTO, MyWorkSnapshot, MyWorkStatus } from "@/types/my-work";
import { isRepeat, nextOccurrence, type Repeat } from "@/lib/my-work/repeat";
import { parseQuickAdd } from "@/lib/my-work/quick-add";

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
    source: r.source === "SLACK" ? "SLACK" : r.source === "DESK" ? "DESK" : "MANUAL",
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
  // Ticking off a repeating one: this one is done, the next one goes on the list, and the
  // repeat moves to it (so un-ticking this one can't make a second "next").
  if (input.status === "DONE") {
    const before = await prisma.myWorkItem.findFirst({ where: { id, ...own(user) } });
    if (!before) throw new NotFoundError("That item doesn't exist.");
    if (before.status !== "DONE" && before.dueDate && isRepeat(before.repeat)) {
      const today = input.today ?? now.toISOString().slice(0, 10);
      const next = nextOccurrence(before.dueDate, before.repeat, today);
      data.repeat = null;
      await prisma.$transaction([
        prisma.myWorkItem.updateMany({ where: { id, ...own(user) }, data }),
        prisma.myWorkItem.create({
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
        }),
      ]);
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

/**
 * Dispatch's view of the asker's own list (§282), as plain lines. Only ever the asker's: the
 * Dispatch tool passes its own EffectiveUser, and refuses in a Slack channel.
 */
export async function myWorkForDispatch(user: EffectiveUser, today: string): Promise<string> {
  const { items, lists } = await loadMyWork(user);
  const listName = new Map(lists.map((l) => [l.id, l.name]));
  const open = items.filter((i) => i.status !== "DONE");
  const line = (i: MyWorkItemDTO) =>
    `- ${i.title}${i.dueDate ? ` · ${i.dueDate < today ? `late (was ${i.dueDate})` : i.dueDate}${i.dueTime ? ` ${i.dueTime}` : ""}` : ""}${
      i.listId && listName.get(i.listId) ? ` · ${listName.get(i.listId)}` : ""
    }${i.repeat ? ` · repeats ${i.repeat.toLowerCase()}` : ""}${i.status === "DOING" ? " · doing" : ""}`;
  const todayItems = open.filter((i) => i.dueDate && i.dueDate <= today);
  const later = open.filter((i) => i.dueDate && i.dueDate > today).sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1));
  const undated = open.filter((i) => !i.dueDate);
  const doneToday = items.filter((i) => i.status === "DONE" && (i.completedAt ?? "").slice(0, 10) === today);
  const block = (title: string, rows: MyWorkItemDTO[]) => (rows.length ? `${title}:\n${rows.slice(0, 40).map(line).join("\n")}` : `${title}: nothing.`);
  return [
    block("Today (and anything still open from before)", todayItems),
    block("Coming up", later),
    block("No day yet", undated),
    `Done today: ${doneToday.length}.`,
  ].join("\n\n");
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
