"use client";

import { useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { GanttChart, type GanttBlock } from "@/components/tasks/gantt-chart";
import { useTimelineTaskCard } from "@/components/tasks/use-timeline-task-card";
import type { WikiBoardCard, WikiTimelineRelease } from "@/types/wiki-board";

/**
 * The public /timeline/[token] Gantt, with the same Categories | Releases switch as the wiki
 * Timeline. The switch only shows when the client has releases on the timeline.
 */
export function PublicTimelineGantt({
  blocks,
  releases,
  cards,
  cardReleases,
}: {
  blocks: GanttBlock[];
  releases: GanttBlock[];
  /** Each task's card, the client's copy (§439): a task opens it. */
  cards?: Record<string, WikiBoardCard>;
  cardReleases?: WikiTimelineRelease[];
}) {
  const [group, setGroup] = useState<"categories" | "releases">("categories");
  const taskCard = useTimelineTaskCard(cards, cardReleases);
  const byRelease = group === "releases" && releases.length > 0;
  return (
    // Client-facing share — no internal "behind schedule" slip overlay.
    <GanttChart
      blocks={byRelease ? releases : blocks}
      slippage={false}
      taskCard={taskCard}
      railLabel={byRelease ? "Releases" : "Categories"}
      controls={
        releases.length > 0 ? (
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
      emptyHint="The timeline will appear here once work is scheduled."
    />
  );
}
