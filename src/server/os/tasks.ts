// The phone's task list (§465): the person's own open tasks, and moving one along. Anything about
// a task beyond its status is changed on the web.

import { taskHref } from "@/lib/my-work/views";
import type { TaskStatus } from "@/types/tasks";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { appUrl } from "@/server/platform/workspaces";
import { listMyOpenTasks, moveMyTask } from "@/server/tasks";

export async function osTasks(actor: OsActor) {
  const { tasks, more } = await listMyOpenTasks(actor.user);
  return {
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      client: t.client.name,
      status: t.status,
      priority: t.priority,
      blocked: t.blockedReason != null,
      dueDate: t.dueDate?.toISOString().slice(0, 10) ?? null,
      url: `${appUrl()}${taskHref(t)}`,
    })),
    more,
  };
}

/** `was` is where it came from, so the phone's Undo puts it back there and not just "to do". */
export async function setOsTaskStatus(actor: OsActor, id: string, status: TaskStatus) {
  const was = await moveMyTask(actor.user, id, status);
  if (!was) throw new OsIngestError("That task isn't on your list any more.", 404);
  return { id, status, was };
}
