// Legacy redirect — old shares were minted as /wiki/<token> (no slug). Resolve the
// token and 307 to the clean /wiki/<slug>/<token> form so existing links keep
// working. (The dynamic segment is named [slug] to share a name with the canonical
// two-segment route; here it usually holds the share token.)
//
// Not a token? A signed-in person who typed /wiki/<client> goes to that client's wiki in
// Portal (§384, src/lib/wiki-forward.ts). Everyone else still gets a 404.

import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolvePublicWiki } from "@/server/wiki";
import { wikiForwardTarget } from "@/lib/wiki-forward";

export default async function LegacyWikiRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug: token } = await params;
  const resolved = await resolvePublicWiki(token);
  if (resolved) redirect(`/wiki/${resolved.wiki.clientSlug}/${token}`);

  const session = await auth();
  const section = (await searchParams).section;
  const target = wikiForwardTarget(token, typeof section === "string" ? section : null, Boolean(session?.user?.id));
  if (!target) notFound();
  redirect(target);
}
