/**
 * The standup preview, grouped exactly as the server posts it (src/server/tasks-standup.ts).
 * Pure so the composer and its tests agree with the post.
 */
import type { MyDayDTO, TaskDTO } from "@/types/tasks";

/** One heading in the standup preview. */
export interface PreviewGroup {
  label: string;
  tasks: TaskDTO[];
}

/**
 * What the post will carry, grouped exactly as the server posts it (tasks-standup.ts): AM is
 * in progress then in review; PM is done today, in review, then still in progress. The preview
 * used to show only the done list for PM, so a developer on a multi-day task saw "nothing to
 * send" and couldn't pick that client, although the post would have included the work.
 */
export function standupPreviewGroups(
  phase: "AM" | "PM" | null,
  day: Pick<MyDayDTO, "doing" | "done" | "posting">,
): PreviewGroup[] {
  if (!phase) return [];
  // ⚠️ The post carries subtasks and the day's own lists don't, so preview what will be posted:
  // otherwise a client could get an update the preview never showed, and someone whose only work
  // is subtasks was told there was nothing to send.
  const data = day.posting ?? day;
  const inReview = data.doing.filter((t) => t.status === "IN_REVIEW" || t.status === "UI_DONE");
  const active = data.doing.filter((t) => t.status !== "IN_REVIEW" && t.status !== "UI_DONE");
  return phase === "AM"
    ? [
        { label: "In progress", tasks: active },
        { label: "In review", tasks: inReview },
      ]
    : [
        { label: "Done today", tasks: data.done },
        { label: "In review", tasks: inReview },
        { label: "Still in progress", tasks: active },
      ];
}

/**
 * What to tell someone after they push. A push is saved whatever Slack does, so "posted" is only
 * said when a channel took it, and a channel that refused is named.
 */
export function standupPushMessage(
  phase: "AM" | "PM",
  res: { posted?: number; slackFailures?: string[] } | null | undefined,
): { text: string; ok: boolean } {
  const posted = res?.posted ?? 0;
  const failures = res?.slackFailures ?? [];
  if (failures.length > 0) {
    return { text: `Pushed to ${posted}. Couldn't post to ${failures.join("; ")}: check the bot is in that channel.`, ok: false };
  }
  if (posted > 0) return { text: `Pushed to ${posted} ${posted === 1 ? "channel" : "channels"}`, ok: true };
  return {
    text: phase === "PM" ? "Saved. Nothing done, in review or in progress to post." : "Saved. Nothing in progress to post.",
    ok: false,
  };
}
