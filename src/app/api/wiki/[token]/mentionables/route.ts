import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { resolveRequestsAccess } from "@/server/wiki-requests-access";
import { listMentionables, mentionSlackStatus } from "@/server/wiki-intake-mentions";

/**
 * Who can be @mentioned from the client's view of their wiki: the client's own
 * people plus the Gitwork people actually involved with them — never the whole
 * staff list, and never an email. Same access as the reply route (§430: a signed-in
 * viewer of the wiki, not the bare link), so the list is reachable exactly where replying is.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const access = await resolveRequestsAccess(req, token);
    if (!access.ok) return apiError(access.error, access.status);
    const wikiId = access.actor.wikiId;
    const wiki = await prisma.clientWiki.findUnique({ where: { id: wikiId }, select: { intakeEnabled: true } });
    if (!wiki?.intakeEnabled) return apiError("Invalid wiki token", 404);
    const [people, slack] = await Promise.all([listMentionables(wikiId, "public"), mentionSlackStatus(wikiId)]);
    return apiOk({ people, slack });
  } catch (err) {
    return fromError(err);
  }
}
