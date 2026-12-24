/** Matching a tool's people to the team (CLAUDE.md §484), and who may be matched. */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { matchPeople, parsePeople, samePeople, type PersonMatch, type TeamPerson, type ToolPerson } from "@/lib/integrations/people";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { ADAPTERS } from "@/server/integrations/adapters";
import type { WriteContext } from "@/server/integrations/adapters/types";
import type { IntegrationProviderId } from "@/lib/integrations/providers";
import { isExternalRole } from "@/types/auth";

const DAY_MS = 86_400_000;

/** Everybody in the business who could be given work: never a guest, and nobody who has left. */
export async function teamPeople(workspaceId: string): Promise<TeamPerson[]> {
  const members = await prisma.workspaceMember.findMany({ where: { workspaceId, ...ACTIVE_MEMBER }, select: { role: true, user: { select: { id: true, name: true, email: true } } } });
  const inside = members.filter((m) => !isExternalRole(m.role));
  const records = await prisma.candidate.findMany({ where: { workspaceId, githubHandle: { not: null }, member: { userId: { in: inside.map((m) => m.user.id) } } }, select: { githubHandle: true, member: { select: { userId: true } } } });
  const github = new Map(records.flatMap((r) => (r.member ? [[r.member.userId, r.githubHandle] as const] : [])));
  return inside.map(({ user }) => ({ ...user, github: github.get(user.id) ?? null })).sort((a, b) => (a.name ?? a.email ?? "").localeCompare(b.name ?? b.email ?? ""));
}

const object = (v: unknown): Prisma.JsonObject => (v && typeof v === "object" && !Array.isArray(v) ? (v as Prisma.JsonObject) : {});

/** The matches that still hold: somebody who has left isn't on anything any more. */
const holding = (config: unknown, team: readonly TeamPerson[]): PersonMatch[] => parsePeople(config).filter((p) => team.some((t) => t.id === p.userId));

/** Everybody there now, and who in the team they are. */
export async function readPeople(provider: IntegrationProviderId, source: WriteContext, team: readonly TeamPerson[]): Promise<{ there: ToolPerson[]; matches: PersonMatch[] }> {
  const read = await ADAPTERS[provider].people!(source);
  const there = [...new Map(read.map((p) => [p.id, p])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return { there, matches: matchPeople(there, team, parsePeople(source.config), provider === "GITHUB") };
}

/** Who's on a card was last agreed under other matches, so it's compared from scratch (engine.ts, agreedBase). */
export async function forgetPeople(db: Pick<Prisma.TransactionClient, "$executeRaw">, connectionId: string): Promise<void> {
  // Only an object has a key to take out: Postgres refuses anything else.
  await db.$executeRaw`UPDATE "IntegrationLink" SET "base" = CASE WHEN jsonb_typeof("base") = 'object' THEN "base" - 'assignee' ELSE "base" END, "holds" = CASE WHEN jsonb_typeof("holds") = 'object' THEN "holds" - 'assignee' ELSE "holds" END WHERE "connectionId" = ${connectionId} AND "entityType" = 'TASK'`;
}

/**
 * The connection's settings for a run, its people looked at again once a day. `changed`: somebody
 * is newly matched, or has gone, so every item should be read again. The caller has the lock.
 */
export async function settlePeople(conn: { id: string; provider: IntegrationProviderId; workspaceId: string; config: Prisma.JsonValue }, source: WriteContext, now: Date, look: boolean): Promise<{ config: Prisma.JsonValue; changed: boolean }> {
  if (!ADAPTERS[conn.provider].people) return { config: conn.config, changed: false };
  const had = object(conn.config);
  const at = typeof had.peopleAt === "string" ? Date.parse(had.peopleAt) : Number.NaN;
  const due = look && !(now.getTime() - at < DAY_MS);
  if (!due && !parsePeople(had).length) return { config: conn.config, changed: false };
  const team = await teamPeople(conn.workspaceId);
  let people = holding(had, team);
  if (due) {
    try {
      people = (await readPeople(conn.provider, source, team)).matches;
    } catch (err) {
      // The cards matter more, and it's asked again tomorrow.
      console.warn("[integrations] a tool's people couldn't be read", { id: conn.id, error: (err as Error).message });
    }
  }
  const config = { ...had, people, ...(due ? { peopleAt: now.toISOString() } : {}) } as unknown as Prisma.JsonObject;
  const changed = !samePeople(had, config);
  if (due || changed) await prisma.integrationConnection.update({ where: { id: conn.id }, data: { config } });
  if (changed) await forgetPeople(prisma, conn.id);
  return { config, changed };
}
