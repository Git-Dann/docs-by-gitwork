/**
 * The client pasted their key on their connect link (CLAUDE.md §445). It is tried against the tool
 * first and kept, encrypted, only if it works. It is never sent back.
 */
import { NextRequest } from "next/server";
import { integrationCredentialsSchema } from "@/server/validators";
import { apiOk } from "@/lib/api-response";
import { integrationFailure } from "@/server/integrations/failure";
import { saveCredentialsForLink } from "@/server/integrations/connections";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const { fields } = integrationCredentialsSchema.parse(await req.json().catch(() => ({})));
    await saveCredentialsForLink(token, fields);
    return apiOk({ ok: true });
  } catch (err) {
    return integrationFailure(err);
  }
}
