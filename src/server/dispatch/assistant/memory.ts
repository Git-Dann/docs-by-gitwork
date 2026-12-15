/**
 * What a person asked Dispatch to remember across chats (§173). Dan, 26 Nov 2026: Dispatch
 * remembered within a chat but not across them.
 *
 * Each note is the person's own: saved when they ask ("remember I'm on iOS") or state a lasting
 * preference, read only into their own chats, listed in the panel where they can delete any of
 * them, and forgotten on request. Capped so a chat's context stays small and cheap.
 *
 * One memory for every way in (§375): Dispatch (panel and Slack), the MCP's memory tools and the
 * Foundry OS phone assistant all read and write these rows. The phone kept its own `OsMemory`
 * until then; those rows move in here once, per person, on their first read
 * (`carryOverOsMemories`), and the table is left in the schema, empty.
 */

import { prisma } from "@/lib/prisma";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { redactSecrets } from "./redact";

export const MAX_MEMORIES = 30;
export const MAX_MEMORY_CHARS = 300;

export interface MemoryRow {
  id: string;
  text: string;
  createdAt: string;
}

type Owner = Pick<EffectiveUser, "id" | "workspaceId">;

export async function listMemories(user: Owner): Promise<MemoryRow[]> {
  await carryOverOsMemories(user);
  const rows = await prisma.dispatchMemory.findMany({
    where: { workspaceId: user.workspaceId, userId: user.id },
    orderBy: { createdAt: "asc" },
    take: MAX_MEMORIES,
    select: { id: true, text: true, createdAt: true },
  });
  return rows.map((r) => ({ id: r.id, text: r.text, createdAt: r.createdAt.toISOString() }));
}

/**
 * Tidy a note: one line, trimmed, capped, and no credentials (§375: a memory is read into every
 * later chat, so a password said in passing must not be kept). Empty means nothing to save.
 */
export function cleanMemory(text: string): string {
  const t = redactSecrets(text).replace(/\s+/g, " ").trim();
  return t.length > MAX_MEMORY_CHARS ? `${t.slice(0, MAX_MEMORY_CHARS - 1)}…` : t;
}

export async function addMemory(user: Owner, text: string): Promise<{ saved: boolean; reason?: string; memory?: MemoryRow }> {
  const note = cleanMemory(text);
  if (!note) return { saved: false, reason: "There was nothing to remember." };
  const existing = await listMemories(user);
  const same = existing.find((m) => m.text.toLowerCase() === note.toLowerCase());
  if (same) return { saved: true, memory: same };
  if (existing.length >= MAX_MEMORIES) {
    return { saved: false, reason: `There are already ${MAX_MEMORIES} things remembered. Delete one in the Dispatch panel (the bookmark) to make room.` };
  }
  const row = await prisma.dispatchMemory.create({
    data: { workspaceId: user.workspaceId, userId: user.id, text: note },
    select: { id: true, text: true, createdAt: true },
  });
  return { saved: true, memory: { id: row.id, text: row.text, createdAt: row.createdAt.toISOString() } };
}

/** Forget notes containing `about` (case-insensitive), or every note when it's "everything". */
export async function forgetMemories(user: Owner, about: string): Promise<number> {
  const q = about.trim().toLowerCase();
  if (!q) return 0;
  const all = /^(everything|all|all of it)$/.test(q);
  const rows = await listMemories(user);
  const ids = rows.filter((r) => all || r.text.toLowerCase().includes(q)).map((r) => r.id);
  if (!ids.length) return 0;
  const res = await prisma.dispatchMemory.deleteMany({ where: { id: { in: ids }, userId: user.id, workspaceId: user.workspaceId } });
  return res.count;
}

export async function deleteMemory(user: Owner, id: string): Promise<boolean> {
  const res = await prisma.dispatchMemory.deleteMany({ where: { id, userId: user.id, workspaceId: user.workspaceId } });
  return res.count > 0;
}

// ── The phone's memories move in (§375) ─────────────────────────────────────

export interface CarryRow {
  text: string;
  createdAt: Date;
}

/**
 * Which of the phone's notes to copy: cleaned the way every new note is, without the empty ones,
 * and without any already kept (or repeated among themselves), compared case-insensitively.
 * Oldest first, each with its own date, so the list still reads in the order things were said.
 * Not capped: dropping a note to fit would lose something the person asked to be kept. Pure.
 */
export function memoriesToCarry(phone: readonly CarryRow[], kept: readonly string[]): CarryRow[] {
  const seen = new Set(kept.map((t) => t.toLowerCase()));
  const out: CarryRow[] = [];
  for (const row of [...phone].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const text = cleanMemory(row.text);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push({ text, createdAt: row.createdAt });
  }
  return out;
}

class CarryOverRace extends Error {}

/**
 * Move this person's Foundry OS memories into their Dispatch memories, once (§375, the same
 * one-off-on-first-read pattern as §370's Commitments to-dos). Copies, de-duplicated by text, and
 * deletes the phone's rows in the same transaction, so a note is never in both places and never
 * lost. Scoped to exactly this person in exactly this business. Idempotent: with nothing left in
 * `OsMemory` it costs one count. Two first reads at once: the second finds the rows already gone
 * and rolls back. Never in the way of a read: a failure is logged and the rows wait for next time.
 */
export async function carryOverOsMemories(user: Owner): Promise<number> {
  const mine = { userId: user.id, workspaceId: user.workspaceId };
  try {
    if (!(await prisma.osMemory.count({ where: mine }))) return 0;
    return await prisma.$transaction(async (tx) => {
      const phone = await tx.osMemory.findMany({ where: mine, select: { id: true, text: true, createdAt: true } });
      if (!phone.length) return 0;
      // Delete first: it locks the rows, so a second first-read waits here and then deletes none.
      const gone = await tx.osMemory.deleteMany({ where: { ...mine, id: { in: phone.map((p) => p.id) } } });
      if (gone.count !== phone.length) throw new CarryOverRace();
      const kept = await tx.dispatchMemory.findMany({ where: mine, select: { text: true } });
      const copy = memoriesToCarry(phone, kept.map((k) => k.text));
      if (copy.length) {
        await tx.dispatchMemory.createMany({ data: copy.map((c) => ({ ...mine, text: c.text, createdAt: c.createdAt })) });
      }
      return copy.length;
    });
  } catch (err) {
    if (!(err instanceof CarryOverRace)) console.error("[dispatch] phone memories not carried over yet", err);
    return 0;
  }
}
