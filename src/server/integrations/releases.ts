/**
 * The client's versions, milestones and projects as the releases their Plan is drawn from
 * (CLAUDE.md §448). The same rules as cards: matched to one that's there before anything is made,
 * compared field by field, and the client's tool wins where both changed the same thing.
 *
 * What a card ships in is one more field of the card, held as the tool's id for the release, so
 * the engine's three-way compare decides it like any other. A release the tool doesn't have reads
 * as "foundry:<id>".
 *
 * Never deletes a release. One deleted here stays deleted, and the cards that were in it are left
 * alone in both places: tidying our plan must not take the version off a client's issues.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { ExternalItem } from "@/lib/integrations/item";
import { localReleaseFields, releaseFields, sameRelease, worthBringingIn, type ExternalRelease } from "@/lib/integrations/release";
import { mergeFields, type FieldMap, type FieldValue } from "@/lib/integrations/three-way";
import { releaseLabel } from "@/lib/tasks/releases";

type Db = Prisma.TransactionClient | typeof prisma;

/** A plan with more than this many is a mistake, or somebody else's archive. */
export const RELEASES_MAX = 300;
const LOCAL = "foundry:";

export interface ReleaseScope {
  connectionId: string;
  workspaceId: string;
  clientId: string;
  /** What the tool is called, for notes. */
  label: string;
}

export interface ReleaseRun {
  created: number;
  matched: number;
  updated: number;
  /** Releases this run linked for the first time: items already read need reading again. */
  linked: number;
  notes: string[];
}

const RELEASE = { id: true, version: true, name: true, startDate: true, endDate: true, orderKey: true, changelogVersion: true, client: { select: { releasesUseChangelog: true } } } as const satisfies Prisma.ClientReleaseSelect;

const linkWhere = (connectionId: string, externalId: string) => ({ connectionId, entityType: "RELEASE", externalId });
const toDate = (v: FieldValue | undefined) => (typeof v === "string" ? new Date(`${v}T00:00:00.000Z`) : null);
const base = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as FieldMap) : null);

function releaseData(fields: FieldMap, take: readonly string[]) {
  const data: { version?: string; name?: string | null; startDate?: Date | null; endDate?: Date | null } = {};
  for (const f of take) {
    if (f === "version") data.version = String(fields.version);
    else if (f === "name") data.name = typeof fields.name === "string" ? fields.name : null;
    else if (f === "startDate" || f === "endDate") data[f] = toDate(fields[f]);
  }
  return data;
}

/** One release from the tool: keep it in step, link it to the one that's here, or make it. */
async function syncRelease(scope: ReleaseScope, r: ExternalRelease, run: ReleaseRun, now: Date): Promise<void> {
  const fields = releaseFields(r);
  const link = await prisma.integrationLink.findFirst({ where: linkWhere(scope.connectionId, r.id), select: { id: true, localId: true, base: true } });
  if (link) {
    const local = await prisma.clientRelease.findFirst({ where: { id: link.localId, workspaceId: scope.workspaceId, clientId: scope.clientId }, select: RELEASE });
    // Deleted here on purpose. Remembered, so it isn't made again every five minutes.
    if (!local) return;
    const merged = mergeFields({ base: base(link.base), local: localReleaseFields(local), external: fields });
    const take = merged.decisions.filter((d) => d.action === "take-external");
    const was = base(link.base);
    if (was && Object.keys(merged.nextBase).every((f) => (was[f] ?? null) === merged.nextBase[f])) return;
    const data = releaseData(fields, take.map((d) => d.field));
    await prisma.$transaction(async (tx) => {
      if (take.length) await tx.clientRelease.updateMany({ where: { id: local.id, workspaceId: scope.workspaceId, clientId: scope.clientId }, data });
      await tx.integrationLink.update({ where: { id: link.id }, data: { base: merged.nextBase as Prisma.InputJsonObject, externalKey: r.name.slice(0, 200) } });
    });
    if (take.length) run.updated++;
    // A release has no comments to say this on.
    if (take.some((d) => d.overwrittenLocal !== undefined)) run.notes.push(`${releaseLabel(local)} was changed here and in ${scope.label}, so ${scope.label}'s version was kept.`);
    return;
  }

  await prisma.$transaction(async (tx) => {
    // The lock the Changelog makes releases under (release-changelog-sync.ts), so the two can't
    // both make the same version.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`release-changelog:${scope.clientId}`}))`;
    const [all, linked] = await Promise.all([
      tx.clientRelease.findMany({ where: { workspaceId: scope.workspaceId, clientId: scope.clientId }, select: RELEASE }),
      tx.integrationLink.findMany({ where: { connectionId: scope.connectionId, entityType: "RELEASE" }, select: { localId: true } }),
    ]);
    const taken = new Set(linked.map((l) => l.localId));
    const same = sameRelease(r, all.filter((x) => !taken.has(x.id)));
    if (same.length > 1) {
      run.notes.push(`${same.length} releases here could be ${scope.label}'s “${r.name}”, so none was linked. Give them different names.`);
      return;
    }
    let localId = same[0]?.id;
    if (localId) {
      // Left as it is, but for a date nobody has set.
      const blanks = (["startDate", "endDate"] as const).filter((f) => same[0][f] === null && fields[f] !== null);
      const next = { startDate: same[0].startDate ?? toDate(fields.startDate), endDate: same[0].endDate ?? toDate(fields.endDate) };
      const backwards = next.startDate && next.endDate && next.startDate > next.endDate;
      if (blanks.length && !backwards) await tx.clientRelease.updateMany({ where: { id: localId, workspaceId: scope.workspaceId, clientId: scope.clientId }, data: releaseData(fields, blanks) });
      run.matched++;
    } else {
      if (!worthBringingIn(r, now)) return;
      if (taken.size >= RELEASES_MAX) {
        run.notes.push(`Only the first ${RELEASES_MAX} releases were brought in.`);
        return;
      }
      const made = await tx.clientRelease.create({
        data: {
          workspaceId: scope.workspaceId,
          clientId: scope.clientId,
          version: String(fields.version),
          name: typeof fields.name === "string" ? fields.name : null,
          startDate: toDate(fields.startDate),
          endDate: toDate(fields.endDate),
          orderKey: all.reduce((m, x) => Math.max(m, x.orderKey), 0) + 1,
        },
        select: { id: true },
      });
      localId = made.id;
      run.created++;
    }
    await tx.integrationLink.create({ data: { connectionId: scope.connectionId, entityType: "RELEASE", externalId: r.id, localId, externalKey: r.name.slice(0, 200), base: fields as Prisma.InputJsonObject } });
    run.linked++;
  });
}

export const emptyReleaseRun = (): ReleaseRun => ({ created: 0, matched: 0, updated: 0, linked: 0, notes: [] });

export async function syncReleases(scope: ReleaseScope, releases: readonly ExternalRelease[], now: Date): Promise<ReleaseRun> {
  const run = emptyReleaseRun();
  for (const r of releases) {
    await syncRelease(scope, r, run, now);
    await new Promise((done) => setImmediate(done));
  }
  run.notes = [...new Set(run.notes)];
  return run;
}

/** The release here that stands for the tool's, or null when there is none (any more). */
export async function localReleaseId(db: Db, scope: Pick<ReleaseScope, "connectionId" | "clientId">, externalId: unknown): Promise<string | null> {
  if (typeof externalId !== "string" || externalId.startsWith(LOCAL)) return null;
  const link = await db.integrationLink.findFirst({ where: linkWhere(scope.connectionId, externalId), select: { localId: true } });
  const r = link ? await db.clientRelease.findFirst({ where: { id: link.localId, clientId: scope.clientId }, select: { id: true } }) : null;
  return r?.id ?? null;
}

/** What a card's release is called in the tool: its id there, or "foundry:<id>" when it has none. */
export async function externalReleaseId(db: Db, connectionId: string, releaseId: string | null): Promise<string | null> {
  if (!releaseId) return null;
  const link = await db.integrationLink.findFirst({ where: { connectionId, entityType: "RELEASE", localId: releaseId }, select: { externalId: true } });
  return link?.externalId ?? `${LOCAL}${releaseId}`;
}

export const onlyInFoundry = (value: FieldValue | undefined): boolean => typeof value === "string" && value.startsWith(LOCAL);

/** A release value in words, for a note on a card. */
export async function releaseWords(scope: Pick<ReleaseScope, "connectionId" | "clientId">, value: FieldValue | undefined): Promise<string | null> {
  if (typeof value !== "string") return null;
  const id = value.startsWith(LOCAL) ? value.slice(LOCAL.length) : await localReleaseId(prisma, scope, value);
  const r = id ? await prisma.clientRelease.findFirst({ where: { id, clientId: scope.clientId }, select: RELEASE }) : null;
  return r ? releaseLabel(r) : null;
}

/**
 * The item with its release among its fields, when we know what that release is here. Without one
 * the field is left out altogether, which the compare reads as "the tool didn't say".
 */
export async function withRelease(scope: ReleaseScope, item: ExternalItem, now: Date): Promise<{ item: ExternalItem; unknown: boolean; made: ReleaseRun | null }> {
  if (item.releaseId === undefined) return { item, unknown: false, made: null };
  const known = item.releaseId === null || (await localReleaseId(prisma, scope, item.releaseId)) !== null;
  let made: ReleaseRun | null = null;
  if (!known && item.releaseName) {
    made = await syncReleases(scope, [{ id: item.releaseId as string, name: item.releaseName, startDate: null, endDate: null, released: false, archived: item.archived }], now);
  }
  if (!known && (!made || (await localReleaseId(prisma, scope, item.releaseId)) === null)) return { item, unknown: true, made };
  return { item: { ...item, fields: { ...item.fields, release: item.releaseId } }, unknown: false, made };
}
