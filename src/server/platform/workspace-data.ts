/**
 * Export a business, and delete one (§369). Platform admins only: every caller has passed
 * requirePlatformAdmin. Like workspaces.ts, this module reaches across businesses on purpose.
 *
 * Which tables, and how to find one business's rows in each, comes from workspace-scope.ts,
 * which derives it from the Prisma schema. Nothing here lists models by hand.
 *
 * The export is a zip, streamed: each table is read a page at a time and each stored file (a
 * Press .docx, a receipt, an upload) one at a time, so a large business never sits in memory.
 * The deletion runs in one transaction, children before parents, and its audit entry is written
 * to Gitwork's own audit log BEFORE anything is deleted, so the record survives the business.
 */

import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { Prisma, type PrismaClient } from "@prisma/client";
import { SCHEMA_MODELS } from "@/generated/schema-models";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { HOME_WORKSPACE_SLUG, PlatformConflictError, PlatformInputError } from "@/lib/platform-rules";
import {
  EXPORT_SKIPPED_MODELS,
  NOT_BUSINESS_DATA,
  buildPlans,
  deleteOrder,
  type ModelPlan,
} from "@/server/platform/workspace-scope";

type Db = PrismaClient | Prisma.TransactionClient;
type Where = Record<string, unknown>;
type Delegate = {
  findMany(args: unknown): Promise<Record<string, unknown>[]>;
  findUnique(args: unknown): Promise<Record<string, unknown> | null>;
  count(args: unknown): Promise<number>;
  deleteMany(args: unknown): Promise<{ count: number }>;
};

const PLANS = buildPlans();
const PLAN_BY_MODEL = new Map(PLANS.map((p) => [p.model, p]));
const ID_FIELD = new Map(
  SCHEMA_MODELS.map((m) => [m.name, m.fields.find((f) => f.isId)?.name ?? "id"]),
);

/** How recent an export must be before a business can be deleted. */
export const EXPORT_FRESH_MS = 24 * 60 * 60 * 1000;
/** Rows read per query when exporting. Files are read one at a time, separately. */
const PAGE_SIZE = 500;

const delegate = (db: Db, plan: ModelPlan) => (db as unknown as Record<string, Delegate>)[plan.delegate];

/**
 * A function from model to its Prisma `where` for one business. Loose-id models need their
 * parents' ids, read once and kept, so call it for every model before deleting anything.
 */
export function workspaceWhere(workspaceId: string, db: Db = prisma) {
  const cache = new Map<string, Promise<Where>>();
  const whereOf = (model: string): Promise<Where> => {
    const hit = cache.get(model);
    if (hit) return hit;
    const plan = PLAN_BY_MODEL.get(model);
    if (!plan) throw new Error(`${model} belongs to no business`);
    const made = (async (): Promise<Where> => {
      const s = plan.scope;
      if (s.kind === "workspace") return { id: workspaceId };
      if (s.kind === "direct") return { workspaceId };
      if (s.kind === "loose") {
        const parent = PLAN_BY_MODEL.get(s.parent)!;
        const rows = await delegate(db, parent).findMany({ where: await whereOf(s.parent), select: { [ID_FIELD.get(s.parent)!]: true } });
        return { [s.field]: { in: rows.map((r) => String(r[ID_FIELD.get(s.parent)!])) } };
      }
      const parts = await Promise.all(s.relations.map(async (r) => ({ [r.field]: { is: await whereOf(r.parent) } })));
      return parts.length === 1 ? parts[0] : { OR: parts };
    })();
    cache.set(model, made);
    return made;
  };
  return whereOf;
}

/** How many rows of each table belong to this business. Tables with none are left out. */
export async function countWorkspaceRows(workspaceId: string, db: Db = prisma): Promise<Record<string, number>> {
  const whereOf = workspaceWhere(workspaceId, db);
  const out: Record<string, number> = {};
  for (const plan of PLANS) {
    const n = await delegate(db, plan).count({ where: await whereOf(plan.model) });
    if (n > 0) out[plan.model] = n;
  }
  return out;
}

// ── Export ──────────────────────────────────────────────────────────────────

const EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
};
const KNOWN_EXT: Record<string, string> = { "Document.pressDoc": ".docx" };

/** A stored file's extension, from the row's own filename or mime type where it has one. */
export function fileExtension(model: string, field: string, row: Record<string, unknown>): string {
  if (KNOWN_EXT[`${model}.${field}`]) return KNOWN_EXT[`${model}.${field}`];
  if (field.toLowerCase().includes("thumb")) return ".jpg";
  for (const key of ["filename", "fileName"]) {
    const name = row[key];
    const ext = typeof name === "string" ? /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] : undefined;
    if (ext) return ext.toLowerCase();
  }
  for (const key of ["mime", "fileMime", "mimeType", "receiptMime"]) {
    const mime = row[key];
    if (typeof mime === "string" && EXT_BY_MIME[mime]) return EXT_BY_MIME[mime];
  }
  return ".bin";
}

const encoder = new TextEncoder();
const line = (value: unknown) =>
  encoder.encode(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");

export interface ExportSummary {
  workspace: { id: string; name: string; slug: string };
  rows: Record<string, number>;
  files: number;
  fileBytes: number;
}

/**
 * The business as a zip, streamed. Pulls are honoured: the next page is not read until the
 * reader has taken what is queued, so a slow download holds a page, not the business.
 * `onDone` runs once the archive is complete (the route writes its audit entry there).
 */
export function workspaceExportStream(
  workspace: { id: string; name: string; slug: string },
  meta: { exportedBy: string; onDone?: (summary: ExportSummary) => Promise<void> },
): ReadableStream<Uint8Array> {
  let wake: (() => void) | null = null;
  let cancelled = false;

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const zip = new Zip((err, chunk, final) => {
          if (cancelled) return;
          if (err) return controller.error(err);
          controller.enqueue(chunk);
          if (final) controller.close();
        });
        const drained = async () => {
          while (!cancelled && (controller.desiredSize ?? 1) <= 0) await new Promise<void>((r) => (wake = r));
          if (cancelled) throw new Error("export cancelled");
        };
        writeArchive(zip, workspace, meta, drained).catch((error: unknown) => {
          zip.terminate();
          if (!cancelled) controller.error(error);
        });
      },
      pull() {
        wake?.();
        wake = null;
      },
      cancel() {
        cancelled = true;
        wake?.();
      },
    },
    { highWaterMark: 16 },
  );
}

/** One business's rows of one table, a page at a time, in id order. */
async function* pages(plan: ModelPlan, where: Where, select: Record<string, boolean>, idField: string) {
  let cursor: unknown = undefined;
  for (;;) {
    const rows = await delegate(prisma, plan).findMany({
      where,
      select,
      orderBy: { [idField]: "asc" },
      take: PAGE_SIZE,
      ...(cursor !== undefined ? { cursor: { [idField]: cursor }, skip: 1 } : {}),
    });
    if (!rows.length) return;
    yield rows;
    if (rows.length < PAGE_SIZE) return;
    cursor = rows[rows.length - 1][idField];
  }
}

async function writeArchive(
  zip: Zip,
  workspace: { id: string; name: string; slug: string },
  meta: { exportedBy: string; onDone?: (summary: ExportSummary) => Promise<void> },
  drained: () => Promise<void>,
) {
  const whereOf = workspaceWhere(workspace.id);
  const summary: ExportSummary = { workspace, rows: {}, files: 0, fileBytes: 0 };

  for (const plan of PLANS) {
    if (plan.exportSkipped) continue;
    const where = await whereOf(plan.model);
    const idField = ID_FIELD.get(plan.model)!;
    const select = Object.fromEntries(plan.exportFields.map((f) => [f, true]));

    // Files first, in a pass of their own. A zip is written one entry at a time, so a file added
    // while the table's .jsonl is still open would wait in memory until it closed.
    const refs = new Map<string, Record<string, { file: string; bytes: number }>>();
    if (plan.fileFields.length) {
      for await (const rows of pages(plan, where, select, idField)) {
        for (const row of rows) {
          for (const field of plan.fileFields) {
            const one = await delegate(prisma, plan).findUnique({ where: { [idField]: row[idField] }, select: { [field]: true } });
            const bytes = one?.[field] as Uint8Array | null | undefined;
            if (!bytes || bytes.byteLength === 0) continue;
            const id = String(row[idField]);
            const path = `files/${plan.model}/${id}/${field}${fileExtension(plan.model, field, row)}`;
            const file = new ZipPassThrough(path);
            zip.add(file);
            file.push(new Uint8Array(bytes), true);
            refs.set(id, { ...refs.get(id), [field]: { file: path, bytes: bytes.byteLength } });
            summary.files += 1;
            summary.fileBytes += bytes.byteLength;
            await drained();
          }
        }
      }
    }

    let data: ZipDeflate | null = null;
    let count = 0;
    for await (const rows of pages(plan, where, select, idField)) {
      if (!data) {
        data = new ZipDeflate(`data/${plan.model}.jsonl`, { level: 6 });
        zip.add(data);
      }
      for (const row of rows) {
        const ref = refs.get(String(row[idField]));
        for (const field of plan.fileFields) row[field] = ref?.[field] ?? null;
        data.push(line(row));
      }
      count += rows.length;
      await drained();
    }
    if (data) data.push(new Uint8Array(0), true);
    if (count) summary.rows[plan.model] = count;
  }

  // The people in it: their names and emails, never their sign-in details or other businesses.
  // includes-archived: an export is the whole business, and its records still name people who left.
  const members = await prisma.workspaceMember.findMany({ where: { workspaceId: workspace.id }, select: { userId: true } });
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set(members.map((m) => m.userId))] } },
    select: { id: true, name: true, email: true, createdAt: true },
    orderBy: { id: "asc" },
  });
  const peopleFile = new ZipDeflate("people.jsonl", { level: 6 });
  zip.add(peopleFile);
  for (const p of people) peopleFile.push(line(p));
  peopleFile.push(new Uint8Array(0), true);

  const manifest = new ZipDeflate("manifest.json", { level: 6 });
  zip.add(manifest);
  manifest.push(
    encoder.encode(
      JSON.stringify(
        {
          format: "foundry-business-export/1",
          business: workspace,
          exportedAt: new Date().toISOString(),
          exportedBy: meta.exportedBy,
          rows: summary.rows,
          files: summary.files,
          fileBytes: summary.fileBytes,
          people: people.length,
          leftOut: {
            secretColumns: Object.fromEntries(PLANS.filter((p) => p.secretFields.length).map((p) => [p.model, p.secretFields])),
            tables: EXPORT_SKIPPED_MODELS,
            notBusinessData: NOT_BUSINESS_DATA,
          },
          readme:
            "One JSON object per line in data/<Table>.jsonl. A stored file is written under files/<Table>/<row id>/ and its column holds { file, bytes }. Secret columns (tokens, passwords, keys, encrypted values) are left out and listed in leftOut.",
        },
        null,
        2,
      ),
    ),
    true,
  );
  await meta.onDone?.(summary);
  zip.end();
}

// ── Delete ──────────────────────────────────────────────────────────────────

/** Does the schema have suspension yet (another workstream adds `Workspace.suspendedAt`)? */
export const SCHEMA_HAS_SUSPENSION = SCHEMA_MODELS
  .find((m) => m.name === "Workspace")!
  .fields.some((f) => f.name === "suspendedAt");

export interface DeletePreflight {
  workspace: { id: string; name: string; slug: string };
  /** Why it can't be deleted yet, or null when it can (given the typed slug). */
  blocked: string | null;
  lastExportAt: string | null;
  /** Null until suspension exists in the schema. */
  suspendedAt: string | null;
  rows: Record<string, number>;
  totalRows: number;
}

async function suspendedAtOf(workspaceId: string): Promise<Date | null> {
  if (!SCHEMA_HAS_SUSPENSION) return null;
  // Raw, so this compiles before the column is in the generated client.
  const rows = await prisma.$queryRaw<{ suspendedAt: Date | null }[]>`SELECT "suspendedAt" FROM "Workspace" WHERE "id" = ${workspaceId}`;
  return rows[0]?.suspendedAt ?? null;
}

/** What deleting this business would remove, and whether it may be deleted now. */
/**
 * How a deletion was asked for. `scheduled` is the purge cron (§420): the business was told 30
 * days ago and emailed an export link then, so the "export in the last 24 hours" rule, which
 * exists for an immediate delete, doesn't apply to it. Every other rule does.
 */
export interface DeleteOptions {
  scheduled?: boolean;
}

export async function deletePreflight(workspaceId: string, now = new Date(), opts: DeleteOptions = {}): Promise<DeletePreflight> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, slug: true, isDemo: true } });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  const lastExport = await prisma.auditLog.findFirst({
    where: { workspaceId, action: "platform.workspace.exported" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const suspendedAt = await suspendedAtOf(workspaceId);
  let blocked: string | null = null;
  if (ws.slug === HOME_WORKSPACE_SLUG) blocked = "Gitwork's own workspace can't be deleted.";
  else if (ws.isDemo) blocked = "Demo Co is reset from its own panel, not deleted.";
  else if (SCHEMA_HAS_SUSPENSION && !suspendedAt) blocked = "Suspend the business first.";
  else if (!opts.scheduled && (!lastExport || now.getTime() - lastExport.createdAt.getTime() > EXPORT_FRESH_MS)) {
    blocked = "Download an export first. Deleting needs one from the last 24 hours, because nothing else can bring the business back.";
  }
  const rows = await countWorkspaceRows(workspaceId);
  return {
    workspace: { id: ws.id, name: ws.name, slug: ws.slug },
    blocked,
    lastExportAt: lastExport?.createdAt.toISOString() ?? null,
    suspendedAt: suspendedAt?.toISOString() ?? null,
    rows,
    totalRows: Object.values(rows).reduce((a, b) => a + b, 0),
  };
}

/**
 * Delete every row that belongs to one business, children before parents, inside the caller's
 * transaction. No checks: the callers make them (deletePlatformWorkspace's preflight, and Demo
 * Co's reset, which names the demo by slug and `isDemo`, §430). `except` keeps whole models,
 * e.g. the Workspace row a caller deletes itself under its own guard.
 */
export async function deleteWorkspaceRows(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  opts: { except?: readonly string[] } = {},
): Promise<Record<string, number>> {
  const order = deleteOrder(PLANS).filter((p) => !opts.except?.includes(p.model));
  const whereOf = workspaceWhere(workspaceId, tx);
  // Every filter before any delete: a loose-id filter reads its parents' ids, which a
  // delete further up the list would otherwise have removed.
  const wheres = new Map<string, Where>();
  for (const plan of order) wheres.set(plan.model, await whereOf(plan.model));
  const counts: Record<string, number> = {};
  for (const plan of order) {
    const res = await delegate(tx, plan).deleteMany({ where: wheres.get(plan.model) });
    if (res.count) counts[plan.model] = res.count;
  }
  return counts;
}

/**
 * Delete one business and everything that is only its own. People keep their accounts (a person
 * can belong to several businesses); their membership of this one goes with it.
 */
export async function deletePlatformWorkspace(
  actorId: string | null,
  workspaceId: string,
  confirmSlug: string,
  opts: DeleteOptions = {},
): Promise<{ workspace: { id: string; name: string; slug: string }; deleted: Record<string, number> }> {
  const pre = await deletePreflight(workspaceId, new Date(), opts);
  if (pre.blocked) throw new PlatformConflictError(pre.blocked);
  if (confirmSlug.trim() !== pre.workspace.slug) throw new PlatformInputError(`Type ${pre.workspace.slug} to confirm.`);

  const home = await prisma.workspace.findUnique({ where: { slug: HOME_WORKSPACE_SLUG }, select: { id: true } });
  if (!home) throw new Error("Gitwork's workspace is missing, so the deletion can't be recorded");

  // The record first, in Gitwork's log, which outlives the business. Not recordAuditEntry: that
  // one swallows a failure, and nothing may be deleted without this row.
  const audit = await prisma.auditLog.create({
    data: {
      workspaceId: home.id,
      actorId,
      action: opts.scheduled ? "platform.workspace.purged" : "platform.workspace.deleted",
      target: `workspace.${pre.workspace.slug}`,
      before: { ...pre.workspace, lastExportAt: pre.lastExportAt, totalRows: pre.totalRows, rows: pre.rows },
      metadata: { stage: "started", ...(opts.scheduled ? { scheduled: true } : {}) },
    },
    select: { id: true },
  });

  try {
    const deleted = await prisma.$transaction(
      (tx) => deleteWorkspaceRows(tx, workspaceId),
      { maxWait: 10_000, timeout: 10 * 60_000 },
    );
    await prisma.auditLog.update({ where: { id: audit.id }, data: { metadata: { stage: "done" }, after: { rows: deleted } } });
    return { workspace: pre.workspace, deleted };
  } catch (error) {
    await recordAuditEntry({
      workspaceId: home.id,
      actorId,
      action: opts.scheduled ? "platform.workspace.purge_failed" : "platform.workspace.delete_failed",
      target: `workspace.${pre.workspace.slug}`,
      metadata: { error: error instanceof Error ? error.message : String(error) },
    });
    throw error;
  }
}
