import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  demoSeedFingerprints,
  leftoverKey,
  matchesFingerprint,
  summariseLeftovers,
  type DemoLeftoverRow,
} from "../demo-cleanup";
import { PULSE_DEMO_SCAN } from "@/server/demo-seeds/pulse";
import { STUDY_DEMO } from "@/server/demo-seeds/study";
import { DEVSIGNAL_DEMO_CANDIDATES } from "@/server/devsignal/seed-demo";
import { BLOCK_GALLERY_CLIENT, BLOCK_GALLERY_TITLE } from "@/server/documents/block-gallery";
import { DEMO_NAMES, PROVENANCE_DEMO_ISSUER, PROVENANCE_DEMO_SCAN_VERSION } from "@/server/provenance/demo-scenarios";

/**
 * The old-demo-data cleanup (§367) finds rows by the seeds' exact values and nothing looser. These
 * pin both halves: what it looks for comes from the seed files, and a record that is only similar
 * is never matched.
 */
const fp = demoSeedFingerprints();
const root = join(__dirname, "../../../..");

describe("the fingerprints come from the seeds", () => {
  it("covers the Pulse scan as it is and as it was before §367", () => {
    expect(fp.pulseScan).toContainEqual({ ...PULSE_DEMO_SCAN });
    expect(fp.pulseScan).toContainEqual({
      projectName: "Estato",
      inputGithubRepo: "estato-hq/estato-platform",
      scanVersion: "2.0",
      healthScore: 63,
    });
  });

  it("covers every Provenance scenario, the Study, the gallery and every DevSignal candidate", () => {
    expect(fp.provenanceScan.map((f) => f.projectName)).toEqual(DEMO_NAMES);
    expect(new Set(fp.provenanceScan.map((f) => f.scanVersion))).toEqual(new Set([PROVENANCE_DEMO_SCAN_VERSION]));
    expect(fp.countermark.map((f) => f.subjectName)).toEqual(DEMO_NAMES);
    expect(new Set(fp.countermark.map((f) => f.issuerName))).toEqual(new Set([PROVENANCE_DEMO_ISSUER]));
    expect(fp.study).toEqual([{ ...STUDY_DEMO }]);
    expect(fp.document).toEqual([{ title: BLOCK_GALLERY_TITLE, documentType: "PROPOSAL", clientName: BLOCK_GALLERY_CLIENT }]);
    for (const c of DEVSIGNAL_DEMO_CANDIDATES) expect(fp.candidate).toContainEqual({ ...c, origin: "EXTERNAL" });
    // The pre-§367 handles, one for one with today's: the same people without the prefix.
    const legacy = fp.candidate.filter((c) => !c.githubHandle.startsWith("demo-"));
    expect(legacy.map((c) => `demo-${c.githubHandle}`).sort()).toEqual(DEVSIGNAL_DEMO_CANDIDATES.map((c) => c.githubHandle).sort());
    for (const c of legacy) expect(c.email).toMatch(/@example\.com$/);
  });
});

describe("matching is exact", () => {
  const estato = { id: "s1", projectName: "Estato", inputGithubRepo: "estato-hq/estato-platform", scanVersion: "2.0", healthScore: 63 };

  it("matches a row the seed wrote", () => {
    expect(matchesFingerprint(estato, fp.pulseScan)).toBe(true);
    expect(matchesFingerprint({ ...PULSE_DEMO_SCAN, id: "s2", workspaceId: "w" }, fp.pulseScan)).toBe(true);
  });

  it("never matches a record that is only similar", () => {
    // A real scan of the same repo, run by the live engine.
    expect(matchesFingerprint({ ...estato, scanVersion: "3.4", healthScore: 71 }, fp.pulseScan)).toBe(false);
    expect(matchesFingerprint({ ...estato, healthScore: 64 }, fp.pulseScan)).toBe(false);
    expect(matchesFingerprint({ ...estato, projectName: "estato" }, fp.pulseScan)).toBe(false);
    expect(matchesFingerprint({ ...estato, projectName: "Estato " }, fp.pulseScan)).toBe(false);
    expect(matchesFingerprint({ ...estato, projectName: "Estato Ltd" }, fp.pulseScan)).toBe(false);
    expect(matchesFingerprint({ ...estato, inputGithubRepo: null }, fp.pulseScan)).toBe(false);
    // A field missing from the row is not a match either.
    const { healthScore: _drop, ...noScore } = estato;
    void _drop;
    expect(matchesFingerprint(noScore, fp.pulseScan)).toBe(false);
  });

  it("a real candidate with a demo person's name is left alone", () => {
    const seeded = { ...DEVSIGNAL_DEMO_CANDIDATES[0], origin: "EXTERNAL" };
    expect(matchesFingerprint(seeded, fp.candidate)).toBe(true);
    expect(matchesFingerprint({ ...seeded, origin: "INTERNAL" }, fp.candidate)).toBe(false);
    expect(matchesFingerprint({ ...seeded, email: "amara@realcompany.co.uk" }, fp.candidate)).toBe(false);
    expect(matchesFingerprint({ ...seeded, githubHandle: "amara" }, fp.candidate)).toBe(false);
  });

  it("a proposal that shares the gallery's title but not its client is left alone", () => {
    const gallery = { title: BLOCK_GALLERY_TITLE, documentType: "PROPOSAL", clientName: BLOCK_GALLERY_CLIENT };
    expect(matchesFingerprint(gallery, fp.document)).toBe(true);
    expect(matchesFingerprint({ ...gallery, clientName: "Northwind" }, fp.document)).toBe(false);
    expect(matchesFingerprint({ ...gallery, documentType: "PRESS" }, fp.document)).toBe(false);
  });

  it("a countermark issued by someone else for a demo-named subject is left alone", () => {
    expect(matchesFingerprint({ subjectName: DEMO_NAMES[0], issuerName: PROVENANCE_DEMO_ISSUER }, fp.countermark)).toBe(true);
    expect(matchesFingerprint({ subjectName: DEMO_NAMES[0], issuerName: "Gitwork" }, fp.countermark)).toBe(false);
  });
});

describe("the preview", () => {
  const rows: DemoLeftoverRow[] = [
    { kind: "candidate", id: "c2", workspaceId: "w1", label: "Mei Lin" },
    { kind: "pulseScan", id: "p1", workspaceId: "w1", label: "Estato" },
    { kind: "candidate", id: "c1", workspaceId: "w2", label: "Amara Okafor" },
  ];

  it("has a key that names exactly these rows, in any order", () => {
    expect(leftoverKey(rows)).toBe(leftoverKey([...rows].reverse()));
    expect(leftoverKey(rows)).not.toBe(leftoverKey(rows.slice(1)));
    expect(leftoverKey([])).not.toBe(leftoverKey(rows));
  });

  it("groups by kind, in a fixed order, and by business", () => {
    const s = summariseLeftovers(rows, new Map([["w1", "Gitwork"], ["w2", "Acme"]]));
    expect(s.total).toBe(3);
    expect(s.kinds.map((k) => [k.kind, k.count, k.names])).toEqual([
      ["pulseScan", 1, ["Estato"]],
      ["candidate", 2, ["Amara Okafor", "Mei Lin"]],
    ]);
    expect(s.workspaces).toEqual([
      { id: "w2", name: "Acme", count: 1 },
      { id: "w1", name: "Gitwork", count: 2 },
    ]);
  });
});

describe("the cleanup's own guards", () => {
  const src = readFileSync(join(root, "src/server/platform/demo-cleanup.ts"), "utf8");

  it("never matches loosely", () => {
    expect(src).not.toMatch(/contains:|startsWith:|endsWith:|mode:\s*"insensitive"|search:/);
  });

  it("every delete names the ids, the fingerprints and 'not the demo'", () => {
    const deletes = src.match(/tx\.\w+\.deleteMany\(\{[^\n]*\}\);/g) ?? [];
    expect(deletes).toHaveLength(6);
    for (const d of deletes) {
      expect(d).toContain("id: ids(");
      expect(d).toContain("workspaceId: notDemo");
      expect(d).toMatch(/OR: fp\.\w+/);
    }
    expect(src).not.toMatch(/prisma\.workspace\.delete/);
  });

  it("removes nothing unless the rows still match the preview's key", () => {
    expect(src).toMatch(/if \(leftoverKey\(rows\) !== key\)\s*\{\s*throw new DemoLeftoversChanged/);
  });
});
