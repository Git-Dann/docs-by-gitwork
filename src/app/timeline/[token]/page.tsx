import { notFound } from "next/navigation";
import { getPublicTimeline } from "@/server/client-timeline";
import type { GanttBlock } from "@/components/tasks/gantt-chart";
import { PublicTimelineGantt } from "@/components/tasks/public-timeline-gantt";
import { formatDate } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { poweredByLabel } from "@/lib/workspace-identity";
import { accentCssFor, loadWorkspaceBrand } from "@/server/workspace-identity";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const timeline = await getPublicTimeline(token);
  return {
    title: timeline ? `${timeline.clientName} — Project timeline` : "Timeline",
    robots: { index: false, follow: false },
  };
}

export default async function PublicTimelinePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const timeline = await getPublicTimeline(token);
  if (!timeline) notFound();

  const toGantt = (b: (typeof timeline.blocks)[number]): GanttBlock => ({
    id: b.id,
    name: b.name,
    startDate: b.startDate,
    endDate: b.endDate,
    estimated: b.estimated,
    color: b.color,
    progress: b.progress,
    tasks: b.tasks,
    statusCounts: b.statusCounts,
    docUrl: b.docUrl ?? null,
  });
  const blocks: GanttBlock[] = timeline.blocks.map(toGantt);
  const releases: GanttBlock[] = (timeline.releases ?? []).map(toGantt);

  // Worked out server-side by the one project rule, so this share says what the wiki says.
  const overall = timeline.overallPercent;

  // The footer names the business that shares it (§271): "Powered by Gitwork" for Gitwork.
  const owner = await prisma.workspaceClient.findFirst({
    where: { timelineShareToken: token, timelineShareEnabled: true },
    select: { workspaceId: true },
  });
  const { identity } = await loadWorkspaceBrand(owner?.workspaceId);
  const powered = poweredByLabel(identity);

  return (
    <main className="min-h-[100dvh] bg-[#FAFAF9] px-4 py-10 sm:px-8">
      <BrandAccentStyle css={accentCssFor(identity)} />
      <div className="mx-auto max-w-[1800px]">
        <header className="mb-6">
          <p
            className="text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-4)]"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            PROJECT TIMELINE
          </p>
          <h1
            className="mt-1 text-[44px] font-normal leading-[1.1] tracking-[-0.03em] text-[var(--text-1)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {timeline.clientName}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--text-3)]">
            Live delivery roadmap · {overall === null ? "no tasks yet" : `${overall}% complete`} · updated {formatDate(timeline.generatedAt)}
          </p>
        </header>

        <PublicTimelineGantt blocks={blocks} releases={releases} cards={timeline.cards} cardReleases={timeline.cardReleases} />

        {powered ? (
          <footer className="mt-8 flex items-center justify-center gap-1.5 text-xs text-[var(--text-4)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/foundry-logo.svg" alt="" className="h-4 w-auto opacity-60" />
            <span>{powered}</span>
          </footer>
        ) : null}
      </div>
    </main>
  );
}
