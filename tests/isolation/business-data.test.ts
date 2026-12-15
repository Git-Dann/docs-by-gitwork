/**
 * Export a business, then delete it (§369), against a real database with two businesses.
 *
 * A is Gitwork (its user is made a platform admin here); B is the business being exported and
 * deleted. A's user is also a member of B, the case a deletion must get right: the person stays,
 * with their A membership, and only their B membership goes.
 *
 * The deletion is checked two ways: every table the schema-derived list knows about has no B
 * rows left, and, independently of that list, no table with a workspaceId column holds B's id.
 */
import { join } from "node:path";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { SCHEMA_HAS_SUSPENSION, countWorkspaceRows, workspaceWhere } from "@/server/platform/workspace-data";
import { buildPlans } from "@/server/platform/workspace-scope";
import { IDS, MARK, seedBoth } from "./fixtures";
import { API_ROOT, callAs } from "./harness";

const EXPORT = join(API_ROOT, "platform/workspaces/[id]/export/route.ts");
const DELETE = join(API_ROOT, "platform/workspaces/[id]/delete/route.ts");
const B = IDS.b.workspace;
const A = IDS.a.workspace;

const exportOf = (side: "a" | "b", workspaceId: string) =>
  callAs(side, "GET", EXPORT, `/api/platform/workspaces/${workspaceId}/export`, { id: workspaceId }, undefined, true);
const deleteOf = (side: "a" | "b", workspaceId: string, confirmSlug: string) =>
  callAs(side, "POST", DELETE, `/api/platform/workspaces/${workspaceId}/delete`, { id: workspaceId }, { json: { confirmSlug } });

/** Rows in every table with a workspaceId column, read with SQL: no derived list involved. */
async function rawWorkspaceCounts(workspaceId: string): Promise<Record<string, number>> {
  const tables = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'workspaceId'`;
  const out: Record<string, number> = {};
  for (const { table_name } of tables) {
    const [row] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table_name}" WHERE "workspaceId" = $1`, workspaceId);
    if (Number(row.n) > 0) out[table_name] = Number(row.n);
  }
  return out;
}

type Rows = { findMany(a: unknown): Promise<{ id: string }[]>; count(a: unknown): Promise<number> };
const table = (delegate: string) => (prisma as unknown as Record<string, Rows>)[delegate];

/** The id of every row of one business, table by table. */
async function rowIds(workspaceId: string): Promise<Map<string, string[]>> {
  const whereOf = workspaceWhere(workspaceId);
  const out = new Map<string, string[]>();
  for (const plan of buildPlans()) {
    const rows = await table(plan.delegate).findMany({ where: await whereOf(plan.model), select: { id: true } });
    if (rows.length) out.set(plan.model, rows.map((r) => r.id).sort());
  }
  return out;
}

let archive: Record<string, Uint8Array> = {};

beforeAll(async () => {
  await seedBoth(prisma);
  await prisma.user.update({ where: { id: IDS.a.user }, data: { isPlatformAdmin: true } });
  // A's person also works in B.
  await prisma.workspaceMember.create({ data: { workspaceId: B, userId: IDS.a.user, role: "ADMIN" } });
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("export and delete a business", () => {
  it("only a platform admin may export or delete", async () => {
    expect((await exportOf("b", A)).status).toBe(403);
    expect((await deleteOf("b", A, "gitwork")).status).toBe(403);
    expect((await callAs("b", "GET", DELETE, `/api/platform/workspaces/${A}/delete`, { id: A })).status).toBe(403);
  });

  it("refuses Gitwork, Demo Co, and a business with no recent export", async () => {
    const home = await deleteOf("a", A, "gitwork");
    expect(home.status).toBe(409);
    expect(home.body).toMatch(/Gitwork's own workspace/);

    const demo = await prisma.workspace.create({ data: { name: "Demo Co", slug: "iso-demo-co", isDemo: true } });
    const refusedDemo = await deleteOf("a", demo.id, "iso-demo-co");
    expect(refusedDemo.status).toBe(409);
    expect(refusedDemo.body).toMatch(/Demo Co/);
    await prisma.workspace.delete({ where: { id: demo.id } });

    // Suspension is checked before the export (§368 + §369), so suspend B for this one check.
    if (SCHEMA_HAS_SUSPENSION) await prisma.$executeRaw`UPDATE "Workspace" SET "suspendedAt" = now() WHERE "id" = ${B}`;
    const unexported = await deleteOf("a", B, "iso-canary");
    if (SCHEMA_HAS_SUSPENSION) await prisma.$executeRaw`UPDATE "Workspace" SET "suspendedAt" = NULL WHERE "id" = ${B}`;
    expect(unexported.status).toBe(409);
    expect(unexported.body).toMatch(/export/i);
    expect(await prisma.workspace.findUnique({ where: { id: B } })).not.toBeNull();
  });

  it("exports everything of B's, its files as files, and nothing of A's or any secret", async () => {
    const res = await exportOf("a", B);
    expect(res.status).toBe(200);
    expect(res.response!.headers.get("content-type")).toBe("application/zip");
    archive = unzipSync(new Uint8Array(await res.response!.arrayBuffer()));
    const text = (name: string) => new TextDecoder().decode(archive[name]);

    const manifest = JSON.parse(text("manifest.json"));
    expect(manifest.business.slug).toBe("iso-canary");

    // Every table B has rows in is in the archive, with every row, unless it is skipped on purpose.
    const counts = await countWorkspaceRows(B);
    const skipped = new Set(buildPlans().filter((p) => p.exportSkipped).map((p) => p.model));
    for (const [model, n] of Object.entries(counts)) {
      if (skipped.has(model) || model === "AuditLog") continue;
      const lines = text(`data/${model}.jsonl`).trim().split("\n");
      expect(lines.length, model).toBe(n);
    }
    expect(text("data/Task.jsonl")).toContain(`${MARK("b")}task`);
    expect(text("data/DispatchMessage.jsonl")).toContain(`${MARK("b")}dispatch-question`);

    // The Press .docx is a file of its own, and its row points at it.
    const docx = archive[`files/Document/${IDS.b.pressDocument}/pressDoc.docx`];
    expect(new TextDecoder().decode(docx.slice(0, 2))).toBe("PK");
    expect(text("data/Document.jsonl")).toContain(`"pressDoc":{"file":"files/Document/${IDS.b.pressDocument}/pressDoc.docx"`);

    // Nothing of A's (people.jsonl names A's person, who is one of B's members too).
    for (const [name, bytes] of Object.entries(archive)) {
      if (name === "people.jsonl") continue;
      expect(new TextDecoder().decode(bytes), name).not.toContain(MARK("a"));
    }
    expect(text("people.jsonl")).toContain(`iso-a@iso-a.test`);

    // No share tokens, credentials or password hashes.
    const all = Object.values(archive).map((b) => new TextDecoder().decode(b)).join("\n");
    for (const secret of [IDS.b.wikiToken, IDS.b.documentToken, IDS.b.scanShareToken, IDS.b.heartbeatToken, IDS.b.onboardingToken]) {
      expect(all, secret).not.toContain(secret);
    }
    expect(text("data/Workspace.jsonl")).not.toMatch(/anthropicApiKey|slackBotToken|billingDetails/);

    // The export is on record, which is what a deletion asks for.
    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: B, action: "platform.workspace.exported" } });
    expect(audit).not.toBeNull();
  });

  it("deletes every row of B and nothing of A's, after the slug is typed", async () => {
    const aBefore = await countWorkspaceRows(A);
    const bIds = await rowIds(B);
    const aRawBefore = await rawWorkspaceCounts(A);
    const bBefore = await countWorkspaceRows(B);
    expect(Object.keys(bBefore).length).toBeGreaterThan(50);

    // Once suspension is in the schema, a business must be suspended before it can be deleted.
    if (SCHEMA_HAS_SUSPENSION) {
      const active = await deleteOf("a", B, "iso-canary");
      expect(active.status).toBe(409);
      expect(active.body).toMatch(/Suspend/);
      await prisma.$executeRaw`UPDATE "Workspace" SET "suspendedAt" = now() WHERE "id" = ${B}`;
    }

    const wrong = await deleteOf("a", B, "iso-canar");
    expect(wrong.status).toBe(400);
    expect(await prisma.workspace.findUnique({ where: { id: B } })).not.toBeNull();

    const res = await deleteOf("a", B, "iso-canary");
    expect(res.status, res.body).toBe(200);

    // B: nothing left, by the derived list and by raw SQL over every workspaceId column.
    expect(await countWorkspaceRows(B)).toEqual({});
    expect(await rawWorkspaceCounts(B)).toEqual({});
    expect(await prisma.workspace.findUnique({ where: { id: B } })).toBeNull();
    // And by id: each row B had before is gone, which also catches a row whose parent went first
    // and left it behind (a loose id, no foreign key to cascade).
    const plansByModel = new Map(buildPlans().map((p) => [p.model, p]));
    for (const [model, ids] of bIds) {
      expect(await table(plansByModel.get(model)!.delegate).count({ where: { id: { in: ids } } }), model).toBe(0);
    }
    expect(bIds.has("DispatchMessage") && bIds.has("TaskComment") && bIds.has("ClientWikiIntakeComment")).toBe(true);

    // A: every table as it was, bar one new audit entry, the record of the deletion.
    const aAfter = await countWorkspaceRows(A);
    expect({ ...aAfter, AuditLog: aAfter.AuditLog - 1 }).toEqual(aBefore);
    const aRawAfter = await rawWorkspaceCounts(A);
    expect({ ...aRawAfter, AuditLog: aRawAfter.AuditLog - 1 }).toEqual(aRawBefore);
    const record = await prisma.auditLog.findFirst({ where: { workspaceId: A, action: "platform.workspace.deleted" } });
    expect(record?.target).toBe("workspace.iso-canary");
    expect(record?.metadata).toEqual({ stage: "done" });

    // People keep their accounts. A's person keeps A, and loses only B.
    expect(await prisma.user.findUnique({ where: { id: IDS.a.user } })).not.toBeNull();
    expect(await prisma.user.findUnique({ where: { id: IDS.b.user } })).not.toBeNull();
    expect(await prisma.workspaceMember.findMany({ where: { userId: IDS.a.user }, select: { workspaceId: true } })).toEqual([{ workspaceId: A }]);
  });
});
