/**
 * Old demo data, found and removed from real businesses (§367).
 *
 * Before Demo Co (§366) every demo seed route wrote into Gitwork's own workspace: a Pulse scan of
 * an invented property app, a Study, fourteen DevSignal candidates, six Provenance scans with
 * their countermarks, and the block gallery proposal. Money, Dispatch, the knowledge index and
 * the weekly emails read them there as real. This finds those rows in every business that is not
 * Demo Co, shows them, and removes exactly what was shown once a platform admin confirms.
 *
 * Three rules:
 *  - A row is found only by the seed's own fixed values, every one of them exact: the names,
 *    titles, repos, versions and addresses the seed files write, imported from those files (and
 *    the frozen pre-§367 values in `demo-cleanup-legacy.ts`). No `contains`, no case folding, no
 *    pattern. A real record that is merely similar is never matched.
 *  - Demo Co (`isDemo`) is never searched and never touched.
 *  - The delete takes the preview's key and removes nothing if the rows found now differ from the
 *    ones shown, so what is removed is what was confirmed.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { PULSE_DEMO_SCAN } from "@/server/demo-seeds/pulse";
import { STUDY_DEMO } from "@/server/demo-seeds/study";
import { DEVSIGNAL_DEMO_CANDIDATES } from "@/server/devsignal/seed-demo";
import { BLOCK_GALLERY_CLIENT, BLOCK_GALLERY_TITLE } from "@/server/documents/block-gallery";
import { DEMO_NAMES, PROVENANCE_DEMO_ISSUER, PROVENANCE_DEMO_SCAN_VERSION } from "@/server/provenance/demo-scenarios";
import { LEGACY_DEVSIGNAL_DEMO_CANDIDATES, LEGACY_PULSE_DEMO_SCANS } from "@/server/platform/demo-cleanup-legacy";

export type DemoLeftoverKind = "pulseScan" | "provenanceScan" | "countermark" | "study" | "candidate" | "document";

/** Each kind's fingerprints. Every field of one must equal the row's value for it to match. */
export interface DemoSeedFingerprints {
  /** The Pulse demo scan, as it is now and as it was before §367. */
  pulseScan: Array<{ projectName: string; inputGithubRepo: string; scanVersion: string; healthScore: number }>;
  provenanceScan: Array<{ projectName: string; scanVersion: string }>;
  countermark: Array<{ subjectName: string; issuerName: string }>;
  study: Array<{ title: string; problemStatement: string }>;
  /** DevSignal showcase candidates; their assessments go with them (cascade). */
  candidate: Array<{ githubHandle: string; name: string; email: string; origin: "EXTERNAL" }>;
  /** The block gallery proposal. */
  document: Array<{ title: string; documentType: "PROPOSAL"; clientName: string }>;
}

export const DEMO_LEFTOVER_LABELS: Record<DemoLeftoverKind, string> = {
  pulseScan: "Pulse demo scan",
  provenanceScan: "Provenance demo scans",
  countermark: "Countermarks",
  study: "Study",
  candidate: "DevSignal candidates, with their assessments",
  document: "Block gallery document",
};

const KIND_ORDER: DemoLeftoverKind[] = ["pulseScan", "provenanceScan", "countermark", "study", "candidate", "document"];

/** Every seed's fingerprints, read from the seed files themselves. */
export function demoSeedFingerprints(): DemoSeedFingerprints {
  const pulse = (fp: { projectName: string; inputGithubRepo: string; scanVersion: string; healthScore: number }) => ({
    projectName: fp.projectName,
    inputGithubRepo: fp.inputGithubRepo,
    scanVersion: fp.scanVersion,
    healthScore: fp.healthScore,
  });
  const candidate = (c: { githubHandle: string; name: string; email: string }) => ({
    githubHandle: c.githubHandle,
    name: c.name,
    email: c.email,
    origin: "EXTERNAL" as const,
  });
  return {
    pulseScan: [pulse(PULSE_DEMO_SCAN), ...LEGACY_PULSE_DEMO_SCANS.map(pulse)],
    provenanceScan: DEMO_NAMES.map((projectName) => ({ projectName, scanVersion: PROVENANCE_DEMO_SCAN_VERSION })),
    countermark: DEMO_NAMES.map((subjectName) => ({ subjectName, issuerName: PROVENANCE_DEMO_ISSUER })),
    study: [{ title: STUDY_DEMO.title, problemStatement: STUDY_DEMO.problemStatement }],
    candidate: [...DEVSIGNAL_DEMO_CANDIDATES.map(candidate), ...LEGACY_DEVSIGNAL_DEMO_CANDIDATES.map(candidate)],
    document: [{ title: BLOCK_GALLERY_TITLE, documentType: "PROPOSAL" as const, clientName: BLOCK_GALLERY_CLIENT }],
  };
}

/** Whether a row carries one of the fingerprints exactly: every field equal, nothing looser. */
export function matchesFingerprint(row: object, fingerprints: readonly object[]): boolean {
  const values = row as Record<string, unknown>;
  return fingerprints.some((fp) => Object.entries(fp).every(([field, value]) => values[field] === value));
}

export interface DemoLeftoverRow {
  kind: DemoLeftoverKind;
  id: string;
  workspaceId: string;
  /** What the preview shows for it: a name or a title. */
  label: string;
}

export interface DemoLeftoverPreview {
  /** Hash of every row found. The delete must be given this, so it removes only what was shown. */
  key: string;
  total: number;
  kinds: Array<{ kind: DemoLeftoverKind; label: string; count: number; names: string[] }>;
  workspaces: Array<{ id: string; name: string; count: number }>;
}

/** The key for a set of rows: the same rows give the same key, in any order. */
export function leftoverKey(rows: readonly Pick<DemoLeftoverRow, "kind" | "id">[]): string {
  const parts = rows.map((r) => `${r.kind}:${r.id}`).sort();
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32);
}

/** Rows grouped for the preview, by kind (in a fixed order) and by business. */
export function summariseLeftovers(rows: readonly DemoLeftoverRow[], workspaceNames: ReadonlyMap<string, string>): DemoLeftoverPreview {
  const kinds = KIND_ORDER.map((kind) => {
    const of = rows.filter((r) => r.kind === kind);
    return { kind, label: DEMO_LEFTOVER_LABELS[kind], count: of.length, names: [...new Set(of.map((r) => r.label))].sort() };
  }).filter((k) => k.count > 0);
  const byWorkspace = new Map<string, number>();
  for (const r of rows) byWorkspace.set(r.workspaceId, (byWorkspace.get(r.workspaceId) ?? 0) + 1);
  const workspaces = [...byWorkspace.entries()]
    .map(([id, count]) => ({ id, name: workspaceNames.get(id) ?? id, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { key: leftoverKey(rows), total: rows.length, kinds, workspaces };
}

/** Demo Co's id (and any other workspace marked as the demo): never searched, never touched. */
async function demoWorkspaceIds(): Promise<string[]> {
  return (await prisma.workspace.findMany({ where: { isDemo: true }, select: { id: true } })).map((w) => w.id);
}

/**
 * Every seeded row in a business that isn't the demo. The query asks for the fingerprints exactly;
 * each row is checked against them again here, so a change to the query can't widen what's found.
 */
export async function findDemoLeftovers(): Promise<DemoLeftoverRow[]> {
  const fp = demoSeedFingerprints();
  const notDemo = { notIn: await demoWorkspaceIds() };
  const [pulseScans, provenanceScans, countermarks, studies, candidates, documents] = await Promise.all([
    prisma.pulseScan.findMany({
      where: { workspaceId: notDemo, OR: fp.pulseScan },
      select: { id: true, workspaceId: true, projectName: true, inputGithubRepo: true, scanVersion: true, healthScore: true },
    }),
    prisma.pulseScan.findMany({
      where: { workspaceId: notDemo, OR: fp.provenanceScan },
      select: { id: true, workspaceId: true, projectName: true, scanVersion: true },
    }),
    prisma.countermark.findMany({
      where: { workspaceId: notDemo, OR: fp.countermark },
      select: { id: true, workspaceId: true, subjectName: true, issuerName: true },
    }),
    prisma.study.findMany({
      where: { workspaceId: notDemo, OR: fp.study },
      select: { id: true, workspaceId: true, title: true, problemStatement: true },
    }),
    prisma.candidate.findMany({
      where: { workspaceId: notDemo, OR: fp.candidate },
      select: { id: true, workspaceId: true, githubHandle: true, name: true, email: true, origin: true },
    }),
    prisma.document.findMany({
      where: { workspaceId: notDemo, OR: fp.document },
      select: { id: true, workspaceId: true, title: true, documentType: true, clientName: true },
    }),
  ]);

  const rows: DemoLeftoverRow[] = [];
  const add = <T extends { id: string; workspaceId: string }>(
    kind: DemoLeftoverKind,
    found: T[],
    label: (row: T) => string,
  ) => {
    for (const row of found) {
      if (matchesFingerprint(row, fp[kind])) rows.push({ kind, id: row.id, workspaceId: row.workspaceId, label: label(row) });
    }
  };
  add("pulseScan", pulseScans, (r) => r.projectName);
  add("provenanceScan", provenanceScans, (r) => r.projectName);
  add("countermark", countermarks, (r) => r.subjectName);
  add("study", studies, (r) => r.title);
  add("candidate", candidates, (r) => r.name);
  add("document", documents, (r) => r.title);
  return rows;
}

async function workspaceNamesFor(rows: readonly DemoLeftoverRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((r) => r.workspaceId))];
  if (ids.length === 0) return new Map();
  const found = await prisma.workspace.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(found.map((w) => [w.id, w.name]));
}

/** The dry run: what would be removed, by kind and by business. Removes nothing. */
export async function previewDemoLeftovers(): Promise<DemoLeftoverPreview> {
  const rows = await findDemoLeftovers();
  return summariseLeftovers(rows, await workspaceNamesFor(rows));
}

export class DemoLeftoversChanged extends Error {
  status = 409;
}

/**
 * Remove what the preview with `key` showed, and nothing else. The rows are found again; if they
 * differ from the preview's, nothing is removed. Each delete names the ids, the fingerprints and
 * "not the demo" together, in one transaction. One audit entry per business it touched.
 */
export async function removeDemoLeftovers(actorId: string, key: string): Promise<DemoLeftoverPreview> {
  const rows = await findDemoLeftovers();
  if (leftoverKey(rows) !== key) {
    throw new DemoLeftoversChanged("What's there has changed since you looked. Look again before removing anything.");
  }
  const summary = summariseLeftovers(rows, await workspaceNamesFor(rows));
  if (rows.length === 0) return summary;

  const fp = demoSeedFingerprints();
  const notDemo = { notIn: await demoWorkspaceIds() };
  const ids = (kind: DemoLeftoverKind) => ({ in: rows.filter((r) => r.kind === kind).map((r) => r.id) });

  await prisma.$transaction(async (tx) => {
    // Countermarks first: their scanId is a loose id by design, so nothing cascades to them.
    await tx.countermark.deleteMany({ where: { id: ids("countermark"), workspaceId: notDemo, OR: fp.countermark } });
    // Checks go with their scan (cascade).
    await tx.pulseScan.deleteMany({ where: { id: ids("pulseScan"), workspaceId: notDemo, OR: fp.pulseScan } });
    await tx.pulseScan.deleteMany({ where: { id: ids("provenanceScan"), workspaceId: notDemo, OR: fp.provenanceScan } });
    // Plan, questions, sessions and report go with the study (cascade).
    await tx.study.deleteMany({ where: { id: ids("study"), workspaceId: notDemo, OR: fp.study } });
    // Assessments, stage results and outcome links go with the candidate (cascade).
    await tx.candidate.deleteMany({ where: { id: ids("candidate"), workspaceId: notDemo, OR: fp.candidate } });
    // Sections, cost lines and phases go with the document (cascade).
    await tx.document.deleteMany({ where: { id: ids("document"), workspaceId: notDemo, OR: fp.document } });
  });

  for (const ws of summary.workspaces) {
    const here = rows.filter((r) => r.workspaceId === ws.id);
    await recordAuditEntry({
      workspaceId: ws.id,
      actorId,
      action: "platform.demo.leftovers_removed",
      target: `workspace.${ws.id}`,
      // On `after`, which the Platform activity list reads (it doesn't read metadata).
      after: {
        removed: Object.fromEntries(
          KIND_ORDER.map((kind) => [kind, here.filter((r) => r.kind === kind).map((r) => r.label)]).filter(([, names]) => names.length > 0),
        ),
        total: here.length,
      },
    });
  }
  return summary;
}
