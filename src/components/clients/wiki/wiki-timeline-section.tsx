"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Segmented } from "@/components/ui/segmented";
import { GanttChart, type GanttBlock, type GanttMilestone } from "@/components/tasks/gantt-chart";
import { projectProgress } from "@/lib/wiki-delivery";
import type { WikiLinkedWork, WikiTimeline } from "@/server/wiki";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";

/**
 * The wiki Timeline page — a client-facing Gantt of the project's feature blocks
 * and milestones. Shared by the public portal (`wiki-public-view`) and the internal
 * preview (`wiki-workspace`). Data comes straight from the client's task-board
 * feature blocks (see `loadWikiTimeline` in server/wiki.ts), so it stays in sync
 * with the standalone /timeline/[token] share.
 */
export function WikiTimelineSection({
  timeline,
  teamAction,
  bare = false,
}: {
  timeline: WikiTimeline;
  /** Team-only control in the card's header (e.g. "Edit on Tasks board"). Never passed on the client's view. */
  teamAction?: ReactNode;
  /**
   * Inside the Plan's card, as its Timeline view (§205): no card of its own, so it isn't a card
   * inside a card. The page's own Timeline (Board off) keeps the card.
   */
  bare?: boolean;
}) {
  // Categories (what the work is about) or Releases (when it ships). The switch only shows
  // when the client has releases, and never inside the Plan (`bare`): there the Timeline draws
  // releases itself, and this is its Phases view (§214). Two release charts on one page was the
  // confusion.
  const [group, setGroup] = useState<"categories" | "releases">("categories");
  const hasReleases = !bare && (timeline.releases ?? []).length > 0;
  const byRelease = group === "releases" && hasReleases;
  const source = byRelease ? (timeline.releases ?? []) : timeline.blocks;
  const blocks: GanttBlock[] = source.map((b) => ({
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
  }));
  // A task's card (§439): the client's copy, loaded with the timeline. A task without one (an
  // older payload, or the cards failed to load) stays plain text.
  const { cards, cardReleases } = timeline;
  const taskCard = useCallback(
    (taskId: string) => {
      const card = cards?.[taskId];
      if (!card) return null;
      const release = card.release ? (cardReleases ?? []).find((r) => r.id === card.release!.id) ?? null : null;
      return { card, release };
    },
    [cards, cardReleases],
  );
  const milestones: GanttMilestone[] = timeline.milestones.map((m) => ({
    id: m.id,
    name: m.name,
    date: m.date,
    color: m.color,
  }));

  // The headline figure is the plan's (the categories), whichever way the chart is grouped,
  // so switching the view never changes the number above it. ⚠️ The ONE project rule
  // (`projectProgress`), not an average of phase bars — averaging made this page say 41%
  // while Delivery, RoundUp and the dashboard said 29% for the same project.
  const overall = projectProgress({ blocks: timeline.blocks, unassigned: timeline.unassigned }).percent;

  const chart = (
    <GanttChart
      blocks={blocks}
      milestones={milestones}
      slippage={false}
      taskCard={taskCard}
      railLabel={byRelease ? "Releases" : "Categories"}
      controls={
        hasReleases ? (
          <Segmented
            label="Group the timeline by"
            value={byRelease ? "releases" : "categories"}
            onChange={setGroup}
            options={[
              { value: "categories", label: "Categories" },
              { value: "releases", label: "Releases" },
            ]}
          />
        ) : null
      }
      emptyHint="The timeline will appear here once project phases are scheduled."
    />
  );

  if (bare) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="max-w-2xl text-[13px] leading-relaxed text-[var(--text-3)]">
            Each bar is a phase of work; progress updates automatically as tasks are completed.
          </p>
          <span className="flex items-center gap-3">
            {timeline.blocks.length > 0 && (
              <span className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                {overall === null ? "NO TASKS YET" : `${overall}% COMPLETE`}
              </span>
            )}
            {teamAction}
          </span>
        </div>
        {chart}
        {(timeline.linked ?? []).map((work, i) => (
          <LinkedWorkCard key={work.source.clientId} work={work} index={i + 2} bare />
        ))}
      </div>
    );
  }

  return (
    // ⚠️ The spacing lives HERE, not in the parents. `wiki-public-view` renders this
    // component as the whole section body, so a bare fragment left card 01 and card
    // 02 touching with no gap at all. One owner for the gap, every caller correct.
    <div className="space-y-5">
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">01</span>
          {" // TIMELINE"}
        </span>
        <span className="flex items-center gap-3">
          {timeline.blocks.length > 0 && (
            <span className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
              {overall === null ? "NO TASKS YET" : `${overall}% COMPLETE`}
            </span>
          )}
          {teamAction}
        </span>
      </div>
      <div className="p-6">
        {/* Section intro — eyebrow + one-line orientation for the client. */}
        <div className="mb-5">
          <p
            className="text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-4)]"
            style={{ fontFamily: MONO }}
          >
            Project Timeline
          </p>
          <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-[var(--text-3)]">
            A live view of your project phases and milestones. Each bar is a phase
            of work; progress updates automatically as tasks are completed.
          </p>
        </div>
        {/* Client-facing wiki timeline — no internal slip overlay. */}
        {chart}
      </div>
    </section>

      {/* ── Linked clients, UNDER the client's own plan ─────────────────────
          Not merged into the Gantt above. A linked workstream is usually
          tracked but not scheduled — YG intelligence has four blocks, 66 tasks
          and not one date — and the Gantt drops anything it cannot give a span
          to, so merging rendered it as nothing at all and read as a broken
          link. A table needs no dates. */}
      {(timeline.linked ?? []).map((work, i) => (
        <LinkedWorkCard key={work.source.clientId} work={work} index={i + 2} />
      ))}
    </div>
  );
}

function LinkedWorkCard({ work, index, bare = false }: { work: WikiLinkedWork; index: number; bare?: boolean }) {
  const pct = work.total === 0 ? null : Math.round((work.done / work.total) * 100);
  const blocks: GanttBlock[] = work.blocks.map((b) => ({
    id: b.id,
    name: b.name,
    startDate: b.startDate,
    endDate: b.endDate,
    estimated: b.estimated,
    color: b.color,
    progress: b.progress,
    tasks: b.tasks,
    statusCounts: b.statusCounts,
  }));
  // ⚠️ Every block here may be undated — YG intelligence has four blocks, 66 tasks
  // and not one date. `GanttChart` draws the rail row regardless and the bar only
  // where there are dates, so the section reads as the same chart as the one above
  // rather than a different widget.
  const undated = work.blocks.every((b) => !b.startDate);
  // Some or all bars estimated from task due dates (blockSpan) — say so in words as well
  // as in the chart's legend, since the client reads this paragraph first.
  const anyEstimated = work.blocks.some((b) => b.estimated);

  return (
    // Bare (inside the Plan's card): a bordered block, not a second card with its own number.
    <section className={bare ? "overflow-hidden rounded-[10px] border border-[var(--border-2)]" : "widget-card"}>
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          {bare ? null : (
            <span className="widget-header__label--number">
              {String(index).padStart(2, "0")}
            </span>
          )}
          {bare ? work.source.name.toUpperCase() : ` // ${work.source.name.toUpperCase()}`}
        </span>
        <span className="widget-header__status" style={{ fontFamily: MONO }}>
          {/* ⚠️ Null, not 0%, when there is nothing to divide by — "0% complete"
              on an empty board reads as failure rather than as no work yet. */}
          {pct === null ? "NO TASKS YET" : `${pct}% COMPLETE`}
        </span>
      </div>
      <div className="p-5 sm:p-6">
        <p className="app-eyebrow">{work.source.name}</p>
        <p className="mt-2 max-w-[70ch] text-[14px] leading-relaxed text-[var(--text-2)]">
          A separate workstream tracked on its own board, shown here alongside this
          project. {work.total} {work.total === 1 ? "task" : "tasks"} in total
          {work.looseTasks.total > 0
            ? `, ${work.looseTasks.total} of them outside any phase`
            : ""}
          .
          {undated && work.blocks.length > 0 ? (
            <>
              {" "}
              {/* Said plainly rather than left as an empty chart: a Gantt with no bars
                  is otherwise indistinguishable from a broken one. */}
              <span className="text-[var(--text-3)]">
                These phases have no dates yet, so they have no bars on the timeline.
              </span>
            </>
          ) : anyEstimated ? (
            <>
              {" "}
              <span className="text-[var(--text-3)]">
                Dashed bars have no dates of their own — they are estimated from the due
                dates of their tasks.
              </span>
            </>
          ) : null}
        </p>
        <div className="mt-4">
          {work.blocks.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-4 text-center text-[13px] text-[var(--text-3)]">
              Nothing on this board yet.
            </p>
          ) : (
            <GanttChart blocks={blocks} milestones={[]} />
          )}
        </div>
      </div>
    </section>
  );
}
