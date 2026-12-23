/**
 * Items waiting for a person (CLAUDE.md §443). GET ?page= lists them; POST { decisions } links each
 * to a card, makes a new one, or skips it. Admin+ with access to the client.
 */
import { NextRequest } from "next/server";
import { integrationDecisionsSchema } from "@/server/validators";
import { apiOk, fromError } from "@/lib/api-response";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { decideReviews, listReviews } from "@/server/integrations/reviews";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Params = { params: Promise<{ slug: string; id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    const page = Number(new URL(req.url).searchParams.get("page") ?? 0);
    return apiOk(await listReviews({ workspaceId: user.workspaceId, clientId, connectionId: id }, Number.isInteger(page) ? page : 0));
  } catch (err) {
    return fromError(err);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    const { decisions } = integrationDecisionsSchema.parse(await req.json().catch(() => ({})));
    return apiOk(await decideReviews({ workspaceId: user.workspaceId, clientId, connectionId: id }, decisions, user.id));
  } catch (err) {
    return fromError(err);
  }
}
