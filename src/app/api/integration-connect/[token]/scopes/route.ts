/**
 * The connect link's last step (CLAUDE.md §193, §445). GET lists what the signed-in account can
 * see (projects, teams, boards…); POST { groupId, scopeId } connects one and starts the first sync.
 */
import { NextRequest, after } from "next/server";
import { integrationScopeSchema } from "@/server/validators";
import { apiOk } from "@/lib/api-response";
import { integrationFailure } from "@/server/integrations/failure";
import { chooseScopeForLink, listScopesForLink } from "@/server/integrations/connections";
import { runConnectionSync } from "@/server/integrations/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    return apiOk({ groups: await listScopesForLink(token) });
  } catch (err) {
    return integrationFailure(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const body = integrationScopeSchema.parse(await req.json().catch(() => ({})));
    const connectionId = await chooseScopeForLink(token, body);
    // The first import can take minutes on a big project: the client doesn't wait for it.
    after(async () => {
      try {
        await runConnectionSync(connectionId);
      } catch (err) {
        console.error("[integrations] first sync failed", { connectionId, error: (err as Error).message });
      }
    });
    return apiOk({ ok: true });
  } catch (err) {
    return integrationFailure(err);
  }
}
