// Provenance — the persistence layer. The only file here that touches Prisma; everything the
// verdict depends on lives in the pure modules (evaluate/lapse/digest) so it stays testable.

import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { CheckConfidence } from "@/server/pulse-checks/confidence";
import { computeDigest, computeSeal, verifyAttestation } from "./digest";
import { sameSubjectWhere } from "./subject";
import { evaluateStandard, type ProvenanceCheckEvidence } from "./evaluate";
import { expiryFor, countermarkStatus } from "./lapse";
import { DEFAULT_STANDARD_ID, getStandard } from "./standard";
import type {
  ProvenanceBlindSpot,
  ProvenanceResult,
  AttestationPayload,
  ClauseOutcome,
  CountermarkGrade,
  CountermarkRecord,
} from "./types";

/** 32 bytes of entropy — the certificate URL's only credential. Matches the Docs pattern. */
function mintToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Build the payload the digest and seal are computed over.
 *
 * Clauses are reduced to `{clauseId, verdict}` and sorted by id: the payload must be a
 * stable function of the *verdict*, not of prose. Rationale text is presentation — if it
 * were included, an innocuous wording change to a rationale would invalidate the seal on
 * every mark ever issued.
 */
export function buildPayload(input: {
  countermarkId: string;
  issuedAt: Date;
  expiresAt: Date;
  issuerName: string;
  subjectName: string;
  subjectRepo: string | null;
  subjectCommit: string | null;
  subjectUrl: string | null;
  standardId: string;
  standardVersion: string;
  grade: CountermarkGrade;
  clauses: ClauseOutcome[];
  blindSpots: ProvenanceBlindSpot[];
  scanId: string;
  scanVersion: string;
  checkCount: number;
}): AttestationPayload {
  return {
    payloadVersion: 1,
    countermarkId: input.countermarkId,
    issuedAt: input.issuedAt.toISOString(),
    issuer: input.issuerName,
    subject: {
      name: input.subjectName,
      repo: input.subjectRepo,
      commit: input.subjectCommit,
      url: input.subjectUrl,
    },
    standardId: input.standardId,
    standardVersion: input.standardVersion,
    grade: input.grade,
    expiresAt: input.expiresAt.toISOString(),
    clauses: input.clauses
      .map((c) => ({ clauseId: c.clauseId, verdict: c.verdict }))
      .sort((a, b) => (a.clauseId < b.clauseId ? -1 : a.clauseId > b.clauseId ? 1 : 0)),
    // Kinds only, de-duplicated and sorted. The statements are generated prose; the KINDS
    // are the claim about what was not established, and that is what must be sealed.
    blindSpotKinds: [...new Set(input.blindSpots.map((b) => b.kind))].sort(),
    evidence: { scanId: input.scanId, scanVersion: input.scanVersion, checkCount: input.checkCount },
  };
}

/**
 * `PulseScanCheck.confidence` is a plain `String?` column, not the enum, so an unrecognised
 * value is possible (an older row, or a future confidence tier). It is mapped to `null`,
 * which the engine reads as MEDIUM — the conservative direction here, because MEDIUM counts
 * as proof and can therefore FAIL a clause. Silently treating an unknown value as LOW would
 * let a genuine failure be downgraded to "not established" and pass a critical clause.
 */
function narrowConfidence(value: string | null): CheckConfidence | null {
  return value === "HIGH" || value === "MEDIUM" || value === "LOW" ? value : null;
}

/**
 * The exact commit a repo scan examined: the one the code-health measure checked out
 * (src/server/code-health/clone.ts reads `git rev-parse HEAD`). Null for URL scans and for
 * scans from before the measure existed. A malformed value is null too: a certificate
 * names a version only when it is certain which one.
 */
export function scanCommit(agentData: unknown): string | null {
  const commit = (agentData as { codeHealth?: { commit?: unknown } | null } | null)?.codeHealth?.commit;
  return typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit) ? commit : null;
}

export class ProvenanceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * The evidence did not establish a grade (INCOMPLETE) and the caller asked for nothing to be
 * written in that case. Thrown BEFORE any write, so the previous mark is untouched. Used by
 * re-examination (recheck.ts): a fresh scan that cannot establish a critical clause must not
 * replace a mark that did.
 */
export class ProvenanceNotEstablishedError extends ProvenanceError {
  grade: CountermarkGrade;
  gradeReason: string;
  constructor(grade: CountermarkGrade, gradeReason: string) {
    super(`The examination did not establish a grade: ${gradeReason}`, 409);
    this.grade = grade;
    this.gradeReason = gradeReason;
  }
}

/**
 * Provenance a completed Pulse scan and issue a countermark against it.
 *
 * Refuses an incomplete scan outright. Attesting on partial evidence is the exact mistake
 * this product exists to prevent, and a `RUNNING` scan's checks are still arriving — a mark
 * issued mid-scan would say "not established" about clauses that were about to pass.
 */
export async function issueCountermark(input: {
  workspaceId: string;
  scanId: string;
  standardId?: string;
  issuerName: string;
  /** Refuse, before writing anything, when the evidence does not establish a grade. */
  requireEstablished?: boolean;
  /**
   * A specific mark this one replaces (re-examination). It is superseded even when the
   * subject name changed between scans (a store listing's name, a renamed project) — the
   * name-based sweep below would miss it — and even if it lapsed while the scan ran, because
   * "superseded by a newer examination" is then more accurate than "nobody re-checked".
   * Never a revoked mark: a withdrawal outranks everything.
   */
  supersedesId?: string;
}): Promise<CountermarkRecord> {
  const standard = getStandard(input.standardId ?? DEFAULT_STANDARD_ID);
  if (!standard) throw new ProvenanceError(`Unknown standard "${input.standardId}".`, 400);

  const scan = await prisma.pulseScan.findFirst({
    where: { id: input.scanId, workspaceId: input.workspaceId },
    include: {
      checks: { select: { checkKey: true, status: true, confidence: true, detail: true } },
      client: { select: { id: true, name: true } },
    },
  });
  if (!scan) throw new ProvenanceError("Scan not found in this workspace.", 404);
  if (scan.status !== "COMPLETED") {
    throw new ProvenanceError(
      `This scan is ${scan.status.toLowerCase()}. A countermark can only be issued from a completed ` +
        `examination — issuing from a partial one would report clauses as unestablished that were still being checked.`,
      409,
    );
  }
  if (scan.checks.length === 0) {
    throw new ProvenanceError("This scan recorded no checks, so there is nothing to attest to.", 409);
  }

  const evidence: ProvenanceCheckEvidence[] = scan.checks.map((c) => ({
    checkKey: c.checkKey,
    status: c.status,
    confidence: narrowConfidence(c.confidence),
    detail: c.detail,
  }));
  const result = evaluateStandard(evidence, standard);
  if (input.requireEstablished && result.grade === "INCOMPLETE") {
    throw new ProvenanceNotEstablishedError(result.grade, result.gradeReason);
  }

  const issuedAt = new Date();
  const expiresAt = expiryFor(issuedAt, standard.id, result.grade);
  const token = mintToken();

  // The digest covers the countermark's own id, so the row is created first and then patched
  // with digest + seal. Both are written in one transaction with the supersession update,
  // so a reader can never see a mark with an empty digest or two live marks for a subject.
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.countermark.create({
      data: {
        workspaceId: input.workspaceId,
        clientId: scan.client?.id ?? null,
        subjectName: scan.projectName,
        subjectRepo: scan.inputGithubRepo,
        // The commit the code-health measure checked out, so the mark is about a version,
        // not a repo whose contents keep changing. Sealed via the payload's subject.commit.
        // Null when unknown (URL scans, older scans): recorded as unknown, never guessed.
        subjectCommit: scan.inputGithubRepo ? scanCommit(scan.agentData) : null,
        subjectUrl: scan.inputUrl,
        scanId: scan.id,
        scanVersion: scan.scanVersion,
        checkCount: scan.checks.length,
        standardId: standard.id,
        standardVersion: standard.version,
        grade: result.grade,
        gradeReason: result.gradeReason,
        clauses: result.clauses as unknown as Prisma.InputJsonValue,
        blindSpots: result.blindSpots as unknown as Prisma.InputJsonValue,
        coverage: result.coverage as unknown as Prisma.InputJsonValue,
        issuerName: input.issuerName,
        issuedAt,
        expiresAt,
        digest: "",
        token,
      },
    });

    const payload = buildPayload({
      countermarkId: row.id,
      issuedAt,
      expiresAt,
      issuerName: input.issuerName,
      subjectName: row.subjectName,
      subjectRepo: row.subjectRepo,
      subjectCommit: row.subjectCommit,
      subjectUrl: row.subjectUrl,
      standardId: standard.id,
      standardVersion: standard.version,
      grade: result.grade,
      clauses: result.clauses,
      blindSpots: result.blindSpots,
      scanId: scan.id,
      scanVersion: scan.scanVersion,
      checkCount: scan.checks.length,
    });

    // Supersede the previous live mark for the same subject. Scoped to marks that are still
    // asserting: re-pointing an already-lapsed or revoked mark would overwrite the more
    // specific reason it stopped counting.
    // §430: scoped to the same client and the same repo/URL too. Keyed on the name alone, a
    // mark for one client's "Website" superseded every other client's "Website".
    await tx.countermark.updateMany({
      where: {
        workspaceId: input.workspaceId,
        ...sameSubjectWhere(row),
        id: { not: row.id },
        revokedAt: null,
        supersededById: null,
        expiresAt: { gt: issuedAt },
      },
      data: { supersededById: row.id },
    });
    if (input.supersedesId) {
      await tx.countermark.updateMany({
        where: {
          id: input.supersedesId,
          workspaceId: input.workspaceId,
          revokedAt: null,
          supersededById: null,
        },
        data: { supersededById: row.id },
      });
    }

    return tx.countermark.update({
      where: { id: row.id },
      data: { digest: computeDigest(payload), seal: computeSeal(payload) },
    });
  });

  return serializeCountermark({ ...created, client: scan.client ?? null });
}

/**
 * Re-derive a stored mark's payload and verify it against its digest and seal — the same check
 * the public certificate page runs. §430: the badge said "sealed" whenever the seal column was
 * set, so a tampered or mis-keyed mark still drew the padlock.
 */
export function verifyCountermarkRecord(mark: CountermarkRecord) {
  const payload = buildPayload({
    countermarkId: mark.id,
    issuedAt: new Date(mark.issuedAt),
    expiresAt: new Date(mark.expiresAt),
    issuerName: mark.issuerName,
    subjectName: mark.subjectName,
    subjectRepo: mark.subjectRepo,
    subjectCommit: mark.subjectCommit,
    subjectUrl: mark.subjectUrl,
    standardId: mark.standardId,
    standardVersion: mark.standardVersion,
    grade: mark.grade,
    clauses: mark.clauses,
    blindSpots: mark.blindSpots,
    scanId: mark.scanId,
    scanVersion: mark.scanVersion,
    checkCount: mark.checkCount,
  });
  return verifyAttestation(payload, mark.digest, mark.seal);
}

type CountermarkRow = Prisma.CountermarkGetPayload<{ include: { client: { select: { id: true; name: true } } } }>;

export function serializeCountermark(row: CountermarkRow, now: Date = new Date()): CountermarkRecord {
  const { status, daysRemaining } = countermarkStatus(
    { expiresAt: row.expiresAt, revokedAt: row.revokedAt, supersededById: row.supersededById },
    now,
  );
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    clientId: row.clientId,
    clientName: row.client?.name ?? null,
    subjectName: row.subjectName,
    subjectRepo: row.subjectRepo,
    subjectCommit: row.subjectCommit,
    subjectUrl: row.subjectUrl,
    scanId: row.scanId,
    scanVersion: row.scanVersion,
    checkCount: row.checkCount,
    standardId: row.standardId,
    standardVersion: row.standardVersion,
    grade: row.grade,
    gradeReason: row.gradeReason,
    clauses: (row.clauses as unknown as ClauseOutcome[]) ?? [],
    blindSpots: (row.blindSpots as unknown as ProvenanceBlindSpot[]) ?? [],
    coverage: (row.coverage as unknown as ProvenanceResult["coverage"]) ?? {
      measured: 0,
      unmeasured: 0,
      total: 0,
      pct: 0,
    },
    issuerName: row.issuerName,
    issuedAt: row.issuedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedReason: row.revokedReason,
    supersededById: row.supersededById,
    digest: row.digest,
    seal: row.seal,
    token: row.token,
    status,
    daysRemaining,
  };
}

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const withClient = { client: { select: { id: true, name: true } } } as const satisfies Prisma.CountermarkInclude;

export async function listCountermarks(workspaceId: string, limit = 50): Promise<CountermarkRecord[]> {
  const rows = await prisma.countermark.findMany({
    where: { workspaceId },
    include: withClient,
    orderBy: { issuedAt: "desc" },
    take: Math.min(Math.max(limit, 1), 200),
  });
  const now = new Date();
  return rows.map((r) => serializeCountermark(r, now));
}

export async function getCountermark(workspaceId: string, id: string): Promise<CountermarkRecord | null> {
  const row = await prisma.countermark.findFirst({ where: { id, workspaceId }, include: withClient });
  return row ? serializeCountermark(row) : null;
}

/** Public lookup by token. No workspace scope — the token IS the credential. */
export async function getCountermarkByToken(token: string): Promise<CountermarkRecord | null> {
  const row = await prisma.countermark.findUnique({ where: { token }, include: withClient });
  return row ? serializeCountermark(row) : null;
}

/**
 * Withdraw a mark. Never deletes: the row stays publicly resolvable and reports REVOKED,
 * so whoever holds the certificate link finds out. Idempotent — re-revoking keeps the
 * original timestamp and reason rather than rewriting the record of when it happened.
 */
export async function revokeCountermark(input: {
  workspaceId: string;
  id: string;
  reason: string;
  byName: string;
}): Promise<CountermarkRecord> {
  const existing = await prisma.countermark.findFirst({
    where: { id: input.id, workspaceId: input.workspaceId },
    include: withClient,
  });
  if (!existing) throw new ProvenanceError("Countermark not found in this workspace.", 404);
  if (existing.revokedAt) return serializeCountermark(existing);

  const updated = await prisma.countermark.update({
    where: { id: existing.id },
    data: { revokedAt: new Date(), revokedReason: input.reason, revokedByName: input.byName },
    include: withClient,
  });
  return serializeCountermark(updated);
}
