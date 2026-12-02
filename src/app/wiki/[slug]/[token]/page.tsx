import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { applyCommentViewer, resolvePublicWiki, resolvePublicWikiMeta } from "@/server/wiki";
import { backfillCommentAuthors } from "@/server/wiki-intake-comment-backfill";
import { publicCommentViewer } from "@/server/wiki-comment-viewer";
import { verifyWikiAccessCookie, wikiAccessCookieName } from "@/server/wiki-access";
import { auth } from "@/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { WikiPublicView } from "@/components/clients/wiki/wiki-public-view";
import { ThemeToggle } from "@/components/theme-toggle";
import { DashboardEditButton } from "@/components/clients/wiki/dashboard-edit";
import { WikiBrandCell } from "@/components/clients/wiki/wiki-brand-cell";

// Session/cookie-dependent (the access lockdown) — render per request.
export const dynamic = "force-dynamic";

const SECTION_LABELS: Record<string, string> = {
  timeline: "Timeline",
  monitors: "Monitors",
  documents: "Resources",
  launchpad: "Launchpad",
  insights: "Charts",
  costs: "Running costs",
  estimates: "Estimates",
  comparisons: "Comparisons",
  pages: "Pages",
  board: "Board",
  roundup: "RoundUp",
  updates: "Updates",
  delivery: "Delivery",
  support: "Support",
  metrics: "Metrics",
  meetings: "Meetings",
  platforms: "Platforms",
  "design-system": "Design System",
  ia: "Information Architecture",
  "dev-guide": "Developer Guide",
  "api-docs": "API Docs",
  architecture: "Architecture",
  runbook: "Runbook",
  "data-model": "Data Model",
  changelog: "Changelog",
  "course-requests": "Course Requests",
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  // Light: the title needs the client's name, not the whole wiki (it was built twice per visit).
  const resolved = await resolvePublicWikiMeta(token);
  if (!resolved) return { title: "Not found" };
  const { clientName } = resolved;
  const sectionLabel = resolved.onlySection
    ? SECTION_LABELS[resolved.onlySection] ?? "Wiki"
    : null;
  const title = `${clientName}${sectionLabel ? ` — ${sectionLabel}` : " — Wiki"}`;
  // Client-relative description so the social unfurl reflects this wiki, not the
  // generic Foundry site copy from the root layout.
  const description = sectionLabel
    ? `${clientName}'s ${sectionLabel}, shared from their knowledge wiki.`
    : `${clientName}'s knowledge wiki — project timeline, documentation, changelog and updates.`;
  return {
    title,
    description,
    robots: { index: false },
    openGraph: { title, description },
  };
}

export default async function PublicWikiPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; token: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { slug, token } = await params;
  const { section } = await searchParams;
  // Course requests, the Board's cards and the code's file contents load on their own once the
  // page is open (§140).
  const resolved = await resolvePublicWiki(token, { courseRequests: false, board: false, code: false });
  if (!resolved) notFound();

  // The token is the source of truth; canonicalise the readable slug in the URL
  // (forgiving of a stale or wrong slug — e.g. after a client rename).
  if (resolved.wiki.clientSlug !== slug) {
    redirect(`/wiki/${resolved.wiki.clientSlug}/${token}`);
  }

  const { onlySection } = resolved;

  // Hard lockdown: the public wiki is viewable only by (a) a logged-in
  // Gitwork/Foundry staff member, or (b) an authenticated client user with a
  // valid access cookie. Anyone else is sent to the central client portal login,
  // which authenticates by email and routes back here (?next).
  const session = await auth();
  const isStaff = Boolean(session?.user?.id);
  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(wikiAccessCookieName(resolved.wiki.id))?.value;
  if (!isStaff) {
    const unlocked = await verifyWikiAccessCookie(resolved.wiki.id, cookieValue);
    if (!unlocked) {
      redirect(`/portal/login?next=${encodeURIComponent(`/wiki/${slug}/${token}`)}`);
    }
  }
  // Old client replies predate author stamping; tie the unambiguous ones to their
  // author first so the permissions below can see them. Bounded, this wiki only.
  await backfillCommentAuthors(resolved.wiki.id);
  // Which replies this viewer may edit or delete (their own) — decided here, on the
  // server, so the author ids never reach the page.
  const viewer = await publicCommentViewer(resolved.wiki.id, cookieValue);
  const wiki = await applyCommentViewer(resolved.wiki, viewer);

  return (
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
          token={token}
        />
      </main>

      {/* Footer */}
      <footer className="border-t border-[rgba(0,0,0,0.08)] bg-white px-4 py-6 md:px-8">
        <div className="flex items-center justify-between text-xs text-[var(--text-4)]">
          <span>
            {wiki.clientName} · Knowledge Wiki
          </span>
          <Link
            href="https://gitwork.co.uk"
            target="_blank"
            rel="noreferrer"
            className="hover:text-[var(--text-2)] transition"
          >
            Powered by Gitwork
          </Link>
        </div>
      </footer>
    </div>
  );
}
