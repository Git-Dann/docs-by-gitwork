// `/wiki/<x>`: one address, three jobs.
//
// 1. Legacy redirect — old shares were minted as /wiki/<token> (no slug). Resolve the token and
//    307 to the clean /wiki/<slug>/<token> form so existing links keep working. (The dynamic
//    segment is named [slug] to share a name with the canonical two-segment route; here it
//    usually holds the share token.)
// 2. The link everyone can share (§385, §399): `/wiki/<client>?section=…&page=…&at=…` opens that
//    client's wiki on that place for whoever is looking — a Gitwork login in Portal, a client user
//    on their own copy — and asks anyone else to sign in first. src/lib/wiki-forward.ts.
// 3. Anything else is a 404.

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isUnfurlBot } from "@/lib/unfurl-bots";
import { verifyWikiAccessCookie, wikiAccessCookieName } from "@/server/wiki-access";
import {
  cleanDeepLink,
  deepLinkQuery,
  wikiForwardTarget,
  wikiShareTarget,
  wikiSignInTarget,
  wikiSlugOf,
} from "@/lib/wiki-forward";

const one = (v: string | string[] | undefined): string | null => (typeof v === "string" ? v : null);

/** The client's own share token for a wiki: the whole-wiki link, else the shared page asked for. */
function shareTokenFor(
  wiki: { shareEnabled: boolean; shareToken: string | null; pageShares: unknown },
  section: string | null,
): string | null {
  if (wiki.shareEnabled && wiki.shareToken) return wiki.shareToken;
  if (!section || !wiki.pageShares || typeof wiki.pageShares !== "object") return null;
  const token = (wiki.pageShares as Record<string, unknown>)[section];
  return typeof token === "string" && token ? token : null;
}

export default async function WikiLinkRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug: segment } = await params;
  const sp = await searchParams;
  const deep = cleanDeepLink({ section: one(sp.section), page: one(sp.page), at: one(sp.at) });

  // 1. A share token still wins, and keeps where in the wiki it was pointing.
  const byToken = await prisma.clientWiki.findFirst({
    where: { OR: [{ shareToken: segment, shareEnabled: true }, { pageShareTokens: { has: segment } }] },
    select: { client: { select: { slug: true } } },
  });
  if (byToken) redirect(`/wiki/${byToken.client.slug}/${segment}${deepLinkQuery(deep)}`);

  const slug = wikiSlugOf(segment);
  if (!slug) notFound();

  // 2a. A Gitwork login: the wiki in Portal. Portal's own gate decides what they may see.
  const session = await auth();
  const team = wikiForwardTarget(slug, deep.section, Boolean(session?.user?.id), deep);
  if (team) redirect(team);

  // 2b. A client user signed in to this client's wiki: their own copy. Only a cookie that checks
  // out for that wiki gets its link, so the address never hands a share token to anyone else.
  const cookieStore = await cookies();
  const candidates = await prisma.clientWiki.findMany({
    where: { client: { slug } },
    select: { id: true, shareEnabled: true, shareToken: true, pageShares: true },
    take: 10,
  });
  for (const wiki of candidates) {
    const value = cookieStore.get(wikiAccessCookieName(wiki.id))?.value;
    if (!value || !(await verifyWikiAccessCookie(wiki.id, value))) continue;
    const token = shareTokenFor(wiki, deep.section);
    if (token) redirect(wikiShareTarget(slug, token, deep));
  }

  // 2c. Anyone else signs in and comes back here. Said the same way whether or not the client
  // exists, so the address confirms no client's name. A link-preview bot gets a plain 404, as it
  // did before (§385): a sign-in page is no preview.
  if (isUnfurlBot((await headers()).get("user-agent"))) notFound();
  redirect(wikiSignInTarget(slug, deep));
}
