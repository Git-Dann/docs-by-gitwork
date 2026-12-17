/**
 * What the people, Backstage and HR tools over MCP share (§405, §406): who a name means, and
 * guests refused. Every tool in people-tools.ts, backstage-tools.ts and hr-tools.ts calls
 * `assertInternal(user)` first.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isExternalRole } from "@/types/auth";
import { ForbiddenError, type EffectiveUser } from "@/server/auth/effective-user";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { getOwnStaffRecordId, listStaff } from "@/server/staff";
import type { ToolDef } from "@/server/mcp/tool-kit";

export type Result = Awaited<ReturnType<ToolDef["handler"]>>;

export interface PeopleToolDeps {
  textResult: (payload: unknown, summary?: string) => Result;
}

/** The MCP's own client lookup (handler.ts), limited to the clients the caller can see. */
export type ResolveClient = (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;

export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** Guests (client users, candidates) never reach leave, Backstage or people records. */
export function assertInternal(user: EffectiveUser): void {
  if (isExternalRole(user.role)) throw new ForbiddenError("Leave and people records are for the team only.");
}

// ── Who someone means ──────────────────────────────────────────────────────

function norm(s: string | null | undefined): string {
  return (s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

export function isMe(input: string | undefined): boolean {
  return !input || norm(input) === "me";
}

/**
 * Pick one of `items` by what a person typed: an id, an email, or a name (exact first, then a
 * unique partial match). Ambiguity is an error naming the candidates, never a guess: a leave
 * request filed against the wrong person is worse than a question.
 */
export function pickOne<T>(
  input: string,
  items: T[],
  keys: (t: T) => { id: string; name: string; email?: string | null; alt?: string | null },
  noun: string,
): T {
  const q = norm(input);
  const exact = items.filter((t) => {
    const k = keys(t);
    return k.id === input.trim() || norm(k.email) === q || norm(k.name) === q || (k.alt ? norm(k.alt) === q : false);
  });
  if (exact.length === 1) return exact[0];
  const pool = exact.length > 1 ? exact : items.filter((t) => {
    const k = keys(t);
    return norm(k.name).includes(q) || (k.alt ? norm(k.alt).includes(q) : false) || norm(k.email).startsWith(q);
  });
  if (pool.length === 1) return pool[0];
  if (pool.length === 0) throw new ForbiddenError(`No ${noun} matches "${input}".`);
  const names = pool.slice(0, 8).map((t) => keys(t).name).join(", ");
  throw new ForbiddenError(`"${input}" could be ${names}. Say which one.`);
}

/** An active member's user id, from "me", an id, an email or a name. */
export async function resolveMemberUserId(user: EffectiveUser, input: string | undefined): Promise<string> {
  if (input === undefined || isMe(input)) return user.id;
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  return pickOne(input, members, (m) => ({ id: m.user.id, name: m.user.name ?? m.user.email, email: m.user.email }), "team member").user.id;
}

/** A Staff record's id, from "me", an id, an email or a name, among the records this person can see. */
export async function resolveStaffRecordId(user: EffectiveUser, input: string): Promise<string> {
  if (norm(input) === "me") {
    // The oldest linked record, the one Backstage → Me and the Staff profile open (§401).
    const own = await getOwnStaffRecordId(user.workspaceId, user.membershipId);
    if (!own) throw new ForbiddenError("You don't have a Staff record yet.");
    return own;
  }
  const [active, archived] = await Promise.all([listStaff(user.workspaceId, "active"), listStaff(user.workspaceId, "archived")]);
  const people = [...active.people, ...archived.people].filter((p) => p.recordId);
  const hit = pickOne(input, people, (p) => ({ id: p.recordId!, name: p.name, email: p.email, alt: p.preferredName }), "Staff record");
  return hit.recordId!;
}
