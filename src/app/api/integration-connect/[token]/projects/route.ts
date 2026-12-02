/**
 * The connect link's project step (CLAUDE.md §192). GET lists the Jira projects the approved
 * account can see; POST { siteId, projectKey } connects that project and starts the first sync.
 */
import { NextRequest, after } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { IntegrationError, chooseProjectForLink, listProjectsForLink } from "@/server/integrations/connections";
import { runConnectionSync } from "@/server/integrations/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    return apiOk({ sites: await listProjectsForLink(token) });
  } catch (err) {
    if (err instanceof IntegrationError) return apiError(err.message, err.status);
    return fromError(err);
  }
}

const chooseSchema = z.object({ siteId: z.string().min(1).max(100), projectKey: z.string().min(1).max(100) });

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const body = chooseSchema.parse(await req.json().catch(() => ({})));
    const connectionId = await chooseProjectForLink(token, body);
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
    if (err instanceof IntegrationError) return apiError(err.message, err.status);
    return fromError(err);
  }
}
