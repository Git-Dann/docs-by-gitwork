import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { assertCan, canManageStarters, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { applyProposal, dismissProposal } from "@/server/curator/apply";
import { curatorProposalActionSchema } from "@/server/validators";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/** Apply or dismiss an LLM proposal. Body: { runId, proposalId, action }. */
export async function POST(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageStarters, "act on curator proposals");
    const body = await request.json();
    const { runId, proposalId, action } = curatorProposalActionSchema.parse(body);
    const workspaceId = await workspaceIdForRequest(request);
    const outcome =
      action === "apply"
        // §430: the approver goes on the audit entry, which recorded nobody.
        ? await applyProposal(workspaceId, runId, proposalId, user?.id ?? null)
        : await dismissProposal(workspaceId, runId, proposalId, user?.id ?? null);
    if (!outcome.ok) return apiError(outcome.reason ?? "Could not process proposal", 400);
    return apiOk({ proposal: outcome.proposal });
  } catch (error) {
    return fromError(error);
  }
}
