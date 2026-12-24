import { prisma } from "@/lib/prisma";
import { DevSignalError } from "./assessment";
import { DEV_SIGNAL_AUDIT_EVENTS } from "./audit";

/**
 * Carry out a candidate's request to have their data deleted. A person always presses the button:
 * nothing is deleted because a form was sent.
 *
 * - Someone we only hold for vetting goes completely: their record, and with it every assessment,
 *   answer, score, GitHub analysis and request (the database cascades them).
 * - Someone already on the team or in Developers keeps their Staff record, which is held for other
 *   reasons, and loses everything DevSignal has on them.
 *
 * What's left is one audit line saying that it was done, when, and by whom. It names nobody.
 */
export interface ErasureResult {
  /** False when they're on Staff or in Developers, so only their assessments went. */
  recordDeleted: boolean;
  assessments: number;
}

export async function eraseForRequest(
  workspaceId: string,
  requestId: string,
  actorId?: string | null,
): Promise<ErasureResult | null> {
  return prisma.$transaction(async (tx) => {
    const request = await tx.devSignalDataRequest.findFirst({
      where: { id: requestId, workspaceId },
      select: { type: true, status: true, createdAt: true, candidateId: true },
    });
    if (!request) return null;
    if (request.type !== "ERASURE") throw new DevSignalError("They didn't ask for their data to be deleted.", 409);
    if (request.status === "RESOLVED") throw new DevSignalError("That request is already closed.", 409);

    const { candidateId } = request;
    const candidate = await tx.candidate.findFirst({
      where: { id: candidateId, workspaceId },
      select: { origin: true, published: true, memberId: true, _count: { select: { placements: true } } },
    });
    // These two have no database link to the record, so deleting it would strand them.
    const [documents, details] = await Promise.all([
      tx.staffDocument.count({ where: { workspaceId, recordId: candidateId } }),
      tx.staffSensitive.count({ where: { workspaceId, recordId: candidateId } }),
    ]);
    const vettingOnly =
      candidate !== null &&
      candidate.origin === "EXTERNAL" &&
      !candidate.published &&
      !candidate.memberId &&
      candidate._count.placements === 0 &&
      documents === 0 &&
      details === 0;

    const theirs = await tx.devSignalAssessment.findMany({ where: { workspaceId, candidateId }, select: { id: true } });
    const ids = theirs.map((a) => a.id);
    // First, while the events still say whose they are: deleting an assessment clears that link.
    await tx.devSignalAuditEvent.deleteMany({
      where: { workspaceId, OR: [{ candidateId }, { assessmentId: { in: ids } }] },
    });
    await tx.devSignalAssessment.deleteMany({ where: { workspaceId, id: { in: ids } } });
    if (vettingOnly) await tx.candidate.delete({ where: { id: candidateId } });

    await tx.devSignalAuditEvent.create({
      data: {
        workspaceId,
        eventType: DEV_SIGNAL_AUDIT_EVENTS.DATA_ERASED,
        actorId: actorId ?? null,
        eventPayload: {
          requestId,
          requestedAt: request.createdAt.toISOString(),
          assessments: ids.length,
          recordDeleted: vettingOnly,
        },
      },
    });
    return { recordDeleted: vettingOnly, assessments: ids.length };
  });
}
