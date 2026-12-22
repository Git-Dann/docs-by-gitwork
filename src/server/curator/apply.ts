/**
 * Curator — apply / dismiss LLM proposals (Super-Admin approved).
 *
 * Proposals live as JSON on the CuratorRun. Applying routes through the SAME mutators the rest of
 * the app uses (updateStarter, saveCheckConfig), then flips the proposal's status in place.
 * STARTER_CONSOLIDATE is advisory-only — there's no safe one-click merge (starters can carry
 * mirrored files), so it can only be dismissed.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { updateStarter } from "@/server/starters";
import { saveCheckConfig } from "@/server/check-config";
import type { CuratorProposal } from "./types";

export interface ApplyOutcome {
  ok: boolean;
  proposal?: CuratorProposal;
  reason?: string;
}

type Tx = Prisma.TransactionClient;
type Loaded = { workspaceId: string; proposals: CuratorProposal[] };

/**
 * Read the run's proposals with the row locked, run `fn`, and write the array back, all in one
 * transaction (§430). The array is one JSON column, so two applies at once each read it, each
 * flipped their own proposal and each wrote the whole array back: the second write undid the
 * first, and the same proposal could be applied twice. `SELECT … FOR UPDATE` makes the second
 * wait and then read the first one's result.
 */
async function withLockedProposals(
  workspaceId: string,
  runId: string,
  fn: (loaded: Loaded) => Promise<ApplyOutcome>,
): Promise<ApplyOutcome> {
  return prisma.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT 1 FROM "CuratorRun" WHERE "id" = ${runId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
    // A run in another workspace reads as not found.
    const run = await tx.curatorRun.findFirst({
      where: { id: runId, workspaceId },
      select: { workspaceId: true, proposals: true },
    });
    if (!run) return { ok: false, reason: "Run not found" };
    const proposals = Array.isArray(run.proposals) ? (run.proposals as unknown as CuratorProposal[]) : [];
    const outcome = await fn({ workspaceId: run.workspaceId, proposals });
    if (outcome.ok) {
      await tx.curatorRun.update({
        where: { id: runId },
        data: { proposals: proposals as unknown as Prisma.InputJsonValue },
      });
    }
    return outcome;
  });
}

/** `actorId` is the person who approved it, recorded on the audit entry (it was always null). */
export async function applyProposal(workspaceId: string, runId: string, proposalId: string, actorId: string | null = null): Promise<ApplyOutcome> {
  const result = await withLockedProposals(workspaceId, runId, async (loaded) => {
    const proposal = loaded.proposals.find((p) => p.id === proposalId);
    if (!proposal) return { ok: false, reason: "Proposal not found" };
    if (proposal.status !== "open") return { ok: false, reason: `Proposal already ${proposal.status}` };

    switch (proposal.kind) {
      case "STARTER_ARCHIVE": {
        const updated = await updateStarter(loaded.workspaceId, proposal.target, { isArchived: true, curatorState: "ARCHIVED" });
        if (!updated) return { ok: false, reason: "Starter not found" };
        break;
      }
      case "STARTER_CONSOLIDATE":
        return { ok: false, reason: "Consolidation is advisory only — merge manually, then archive the duplicates." };
      case "CHECK_DISABLE":
        await saveCheckConfig(loaded.workspaceId, { checkKey: proposal.target, enabled: false });
        break;
      case "CHECK_SEVERITY": {
        const severity = proposal.payload?.severity;
        if (severity !== "WARN" && severity !== "FAIL") return { ok: false, reason: "Invalid severity" };
        await saveCheckConfig(loaded.workspaceId, { checkKey: proposal.target, severityOverride: severity });
        break;
      }
      case "CHECK_RELABEL": {
        const label = proposal.payload?.label;
        if (typeof label !== "string" || !label.trim()) return { ok: false, reason: "Invalid label" };
        await saveCheckConfig(loaded.workspaceId, { checkKey: proposal.target, labelOverride: label.trim() });
        break;
      }
      default:
        return { ok: false, reason: "Unknown proposal kind" };
    }

    proposal.status = "applied";
    return { ok: true, proposal };
  });
  if (result.ok && result.proposal) {
    await recordAuditEntry({
      workspaceId,
      actorId,
      action: "curator.proposal.applied",
      target: runId,
      metadata: { proposalId, kind: result.proposal.kind, targetRef: result.proposal.target },
    });
  }
  return result;
}

export async function dismissProposal(workspaceId: string, runId: string, proposalId: string, actorId: string | null = null): Promise<ApplyOutcome> {
  const result = await withLockedProposals(workspaceId, runId, async (loaded) => {
    const proposal = loaded.proposals.find((p) => p.id === proposalId);
    if (!proposal) return { ok: false, reason: "Proposal not found" };
    if (proposal.status !== "open") return { ok: false, reason: `Proposal already ${proposal.status}` };
    proposal.status = "dismissed";
    return { ok: true, proposal };
  });
  if (result.ok && result.proposal) {
    await recordAuditEntry({
      workspaceId,
      actorId,
      action: "curator.proposal.dismissed",
      target: runId,
      metadata: { proposalId, kind: result.proposal.kind },
    });
  }
  return result;
}
