import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { issueHost, listHosts } from "@/server/os/agent";
import { osAgentHostIssueSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/agent/hosts — the caller's machines, with what each offers and whether it's online. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk({ hosts: await listHosts(actor) }));
}

/** POST /api/os/v1/agent/hosts — register a machine; returns its token once. */
export async function POST(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await issueHost(actor, osAgentHostIssueSchema.parse(await request.json()).name), { status: 201 }));
}
