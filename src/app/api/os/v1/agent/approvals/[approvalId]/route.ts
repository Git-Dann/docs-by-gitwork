import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { decide } from "@/server/os/agent";
import { osAgentDecisionSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/agent/approvals/{id} — APPROVE or DENY, once, while it is live. */
export async function POST(request: Request, { params }: { params: Promise<{ approvalId: string }> }) {
  const { approvalId } = await params;
  return withOsActor(request, async (actor) => apiOk(await decide(actor, approvalId, osAgentDecisionSchema.parse(await request.json()).decision)));
}
