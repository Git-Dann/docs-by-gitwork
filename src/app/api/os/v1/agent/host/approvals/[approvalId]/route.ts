import { apiOk } from "@/lib/api-response";
import { withAgentHost } from "@/server/os/http";
import { hostApproval } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/agent/host/approvals/{id} — the decision, and the session's state. */
export async function GET(request: Request, { params }: { params: Promise<{ approvalId: string }> }) {
  const { approvalId } = await params;
  return withAgentHost(request, async (host) => apiOk(await hostApproval(host, approvalId)));
}
