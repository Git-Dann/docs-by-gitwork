import { notFound, redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { isUnfurlBot } from "@/lib/unfurl-bots";
import { cleanDeepLink, deepLinkQuery } from "@/lib/wiki-forward";
import { SIZE } from "@/lib/og/constants";
import {
  WIKI_SHARE_SECTION_LABELS,
  wikiShareDescription,
  wikiShareImagePath,
  wikiShareTitle,
} from "@/lib/wiki-share-preview";
import { loadWikiSharePreview } from "@/server/wiki-share-preview";
import { applyCommentViewer, resolvePublicWiki, resolvePublicWikiMeta } from "@/server/wiki";
import { backfillCommentAuthors } from "@/server/wiki-intake-comment-backfill";
import { publicCommentViewer } from "@/server/wiki-comment-viewer";
import { verifyWikiAccessCookie, wikiAccessCookieName } from "@/server/wiki-access";
import { wikiStaffViewer } from "@/server/wiki-board-access";
import type { Metadata } from "next";
import Link from "next/link";
import { WikiPublicView } from "@/components/clients/wiki/wiki-public-view";
import { shareViewerSeesInvoices } from "@/server/wiki-invoices";
import { ThemeToggle } from "@/components/theme-toggle";
import { DashboardEditButton } from "@/components/clients/wiki/dashboard-edit";
import { WikiBrandCell } from "@/components/clients/wiki/wiki-brand-cell";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { WorkspaceIdentityProvider } from "@/components/brand/workspace-identity-context";
import { poweredByLabel } from "@/lib/workspace-identity";
import { prisma } from "@/lib/prisma";
import { accentCssFor, loadWorkspaceBrand } from "@/server/workspace-identity";

// Session/cookie-dependent (the access lockdown) — render per request.
export const dynamic = "force-dynamic";

/** The unfurl's site name: "Foundry by Gitwork" for Gitwork's wikis, the product name for others (§271). */
async function wikiSiteName(token: string): Promise<string> {
  const meta = await resolvePublicWikiMeta(token).catch(() => null);
  const { identity } = await loadWorkspaceBrand(meta?.workspaceId);
  return identity.isGitwork ? "Foundry by Gitwork" : identity.productName;
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; token: string }>;
  searchParams: Promise<{ section?: string }>;
}): Promise<Metadata> {
  const { slug, token } = await params;
  const { section } = await searchParams;
  // A pasted link's preview (§240): Slack, Teams and the rest are shown the page the link opens on
  // and its headline ("v2.0.5, due Mon 14 Dec, 8 of 12 done"). Only they ask for it, so a person's
  // visit keeps the light read below instead of building the wiki twice (§140).
  const ua = (await headers()).get("user-agent");
  if (isUnfurlBot(ua)) {
    const preview = await loadWikiSharePreview(token, section ?? null).catch(() => null);
    if (!preview) return { title: "Not found", robots: { index: false } };
    const title = wikiShareTitle(preview);
    const description = wikiShareDescription(preview);
    const image = { url: wikiShareImagePath(slug, token, preview.section), width: SIZE.width, height: SIZE.height, alt: title };
    return {
      title: { absolute: title },
      description,
      robots: { index: false },
      openGraph: { title, description, siteName: await wikiSiteName(token), images: [image] },
      twitter: { card: "summary_large_image", title, description, images: [image.url] },
    };
  }
  // Light: the title needs the client's name, not the whole wiki (it was built twice per visit).
  const resolved = await resolvePublicWikiMeta(token);
  if (!resolved) return { title: "Not found" };
  const { clientName } = resolved;
  const sectionLabel = resolved.onlySection ? WIKI_SHARE_SECTION_LABELS[resolved.onlySection] ?? "Wiki" : null;
  const title = `${clientName}${sectionLabel ? ` — ${sectionLabel}` : " — Wiki"}`;
  return { title, robots: { index: false } };
}

export default async function PublicWikiPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; token: string }>;
  searchParams: Promise<{ section?: string; page?: string; at?: string }>;
}) {
  const { slug, token } = await params;
  const sp = await searchParams;
  const { section } = sp;
  // Where in the wiki the link points (§399): the section, a page in Pages and a heading on it.
  // Carried through every redirect below, so signing in never drops it.
  const deep = cleanDeepLink({ section: sp.section ?? null, page: sp.page ?? null, at: sp.at ?? null });
  // Course requests, the Board's cards and the code's file contents load on their own once the
  // page is open (§140).
  const resolved = await resolvePublicWiki(token, { courseRequests: false, board: false, code: false });
  if (!resolved) notFound();

  // The token is the source of truth; canonicalise the readable slug in the URL
  // (forgiving of a stale or wrong slug — e.g. after a client rename).
  if (resolved.wiki.clientSlug !== slug) {
    redirect(`/wiki/${resolved.wiki.clientSlug}/${token}${deepLinkQuery(deep)}`);
  }

  const { onlySection } = resolved;

  // Hard lockdown: the public wiki is viewable only by (a) a logged-in
  // Gitwork/Foundry staff member, or (b) an authenticated client user with a
  // valid access cookie. Anyone else is sent to the central client portal login,
  // which authenticates by email and routes back here (?next).
  // This client's team only, not any Foundry sign-in (wikiStaffViewer).
  const isStaff = (await wikiStaffViewer(resolved.wiki.id)) !== null;
  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(wikiAccessCookieName(resolved.wiki.id))?.value;
  if (!isStaff) {
    const unlocked = await verifyWikiAccessCookie(resolved.wiki.id, cookieValue);
    if (!unlocked) {
      // A link-preview crawler stays on this page: sent to sign in, it previews every pasted link
      // as "Client Portal — Sign in" (§240). It gets the metadata above and this, nothing more.
      if (isUnfurlBot((await headers()).get("user-agent"))) {
        return (
          <main className="mx-auto max-w-xl px-6 py-24 text-[var(--text-2)]">
            <h1 className="text-[22px] text-[var(--text-1)]">{resolved.wiki.clientName}</h1>
            <p className="mt-2 text-[14px]">This is a private client wiki. Sign in to open it.</p>
          </main>
        );
      }
      const next = `/wiki/${slug}/${token}${deepLinkQuery(deep)}`;
      redirect(`/portal/login?next=${encodeURIComponent(next)}`);
    }
  }
  // Old client replies predate author stamping; tie the unambiguous ones to their
  // author first so the permissions below can see them. Bounded, this wiki only.
  await backfillCommentAuthors(resolved.wiki.id);
  // Which replies this viewer may edit or delete (their own) — decided here, on the
  // server, so the author ids never reach the page.
  const viewer = await publicCommentViewer(resolved.wiki.id, cookieValue);
  const wiki = await applyCommentViewer(resolved.wiki, viewer);

  // The wiki is branded as the business that runs it, whoever is looking (§271).
  const owner = await prisma.clientWiki.findUnique({
    where: { id: resolved.wiki.id },
    select: { client: { select: { workspaceId: true } } },
  });
  const { identity } = await loadWorkspaceBrand(owner?.client.workspaceId);
  const powered = poweredByLabel(identity);
  // Invoices are per person (§390), never part of the wiki everyone on this link gets: a client
  // user ticked for them, or a member who sees money. A one-page share never carries them.
  const invoices = onlySection ? false : await shareViewerSeesInvoices(resolved.wiki.id, cookieValue);

  return (
    <WorkspaceIdentityProvider identity={identity}>
    <BrandAccentStyle css={accentCssFor(identity)} />
    <div className="flex min-h-screen flex-col bg-[var(--surface-0)]">
      {/* Header: the Foundry logo above the sidebar (WikiBrandCell), level with the bar beside it,
          as on the team's wiki. */}
      <header className="flex h-14 shrink-0 items-stretch border-b border-[var(--border-1)] bg-[var(--surface-0)]">
        <WikiBrandCell sidebar={!onlySection} />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 md:px-8">
        <p
          className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          {wiki.clientName}{" // Wiki"}
        </p>
        {/* Edit (dashboard only — it renders nothing elsewhere) sits beside the same
            Light/Dark/System control as the rest of Foundry. */}
        <div className="flex shrink-0 items-center gap-2">
          <DashboardEditButton />
          <ThemeToggle />
        </div>
        </div>
      </header>

      {/* Content grows to fill the viewport so the footer stays pinned to the bottom
          AND the sidebar divider spans the full height (flex-col → child stretches). */}
      <main className="flex flex-1 flex-col">
        <WikiPublicView
          wiki={wiki}
          onlySection={onlySection}
          initialSection={section ?? null}
          initialPage={deep.page}
          initialAt={deep.at}
          token={token}
          invoices={invoices}
        />
      </main>

      {/* Footer */}
      <footer className="border-t border-[rgba(0,0,0,0.08)] bg-white px-4 py-6 md:px-8">
        <div className="flex items-center justify-between text-xs text-[var(--text-4)]">
          <span>
            {wiki.clientName} · Knowledge Wiki
          </span>
          {identity.isGitwork ? (
            <Link
              href="https://gitwork.co.uk"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--text-2)] transition"
            >
              Powered by Gitwork
            </Link>
          ) : powered ? (
            <span>{powered}</span>
          ) : null}
        </div>
      </footer>
    </div>
    </WorkspaceIdentityProvider>
  );
}
