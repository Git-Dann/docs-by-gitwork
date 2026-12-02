/**
 * Who may write a wiki Page (§180), and as whom. The same posture as the Board
 * (src/server/wiki-board-access.ts), which this mirrors:
 *   - on the client's link: the link must open the whole wiki or the Pages section, the section
 *     must be on, and the writer is the client's signed-in wiki user (or this client's own team,
 *     signed in to Foundry). A link alone, with nobody signed in, writes nothing;
 *   - on the internal wiki: a signed-in developer or above who can open this client.
 */
import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireAuthedUser, assertCan, canManageClients, ForbiddenError } from "@/server/auth/effective-user";
import { isAtLeast } from "@/types/auth";
import { assertClientInScope } from "@/server/tasks";
import { resolveWikiAccessUser, wikiAccessCookieName } from "@/server/wiki-access";
import { teamWriterFor, wikiForToken } from "@/server/wiki-board-access";
import { TextPageError, type TextPageWriter } from "@/server/wiki-text-pages";

export async function resolveTextPagesWriter(req: NextRequest, token: string): Promise<{ wikiId: string; writer: TextPageWriter }> {
  const found = await wikiForToken(token);
  if (!found) throw new TextPageError("Not found", 404);
  const { wiki, onlySection } = found;
  if (onlySection && onlySection !== "pages") throw new TextPageError("This link doesn't give access to Pages.", 403);
  const flags = await prisma.clientWiki.findUnique({ where: { id: wiki.id }, select: { pagesEnabled: true } });
  if (!flags?.pagesEnabled) throw new TextPageError("Pages are switched off for this wiki, so they can't be changed.", 409);

  const clientUser = await resolveWikiAccessUser(wiki.id, req.cookies.get(wikiAccessCookieName(wiki.id))?.value);
  if (clientUser) return { wikiId: wiki.id, writer: { kind: "client", wikiUserId: clientUser.id, name: clientUser.displayName } };
  const staff = await auth();
  if (staff?.user?.id) {
    const team = await teamWriterFor(staff.user.id, wiki.client.workspaceId, wiki.clientId);
    if (team) return { wikiId: wiki.id, writer: { kind: "team", userId: team.id, name: team.name } };
  }
  throw new TextPageError("Please sign in to your portal to make changes.", 401);
}

export async function resolveInternalTextPagesWriter(
  req: Request,
  slug: string,
  scope: "write" | "manage" = "write",
): Promise<{ wikiId: string; clientId: string; writer: TextPageWriter }> {
  const user = await requireAuthedUser(req);
  if (scope === "manage") assertCan(user, canManageClients, "manage Pages");
  else if (!isAtLeast(user.role, "DEVELOPER")) throw new ForbiddenError("You don't have permission to change Pages.");
  const client = await prisma.workspaceClient.findUnique({
    where: { workspaceId_slug: { workspaceId: user.workspaceId, slug } },
    select: { id: true, wiki: { select: { id: true } } },
  });
  if (!client) throw new TextPageError("Client not found", 404);
  await assertClientInScope(user, client.id);
  const wikiId =
    client.wiki?.id ?? (await prisma.clientWiki.upsert({ where: { clientId: client.id }, create: { clientId: client.id }, update: {}, select: { id: true } })).id;
  return { wikiId, clientId: client.id, writer: { kind: "team", userId: user.id, name: user.name?.trim() || user.email || "Gitwork" } };
}
