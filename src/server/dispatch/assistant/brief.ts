/**
 * Gathers what the Dispatch brief needs (src/lib/dispatch/brief.ts) for one person and client,
 * through the same scope as Dispatch's tools: only the person's clients, only what they can see.
 * No AI: opening the panel costs nothing.
 */

import { buildBrief, type Brief, type BriefTask } from "@/lib/dispatch/brief";
import type { EffectiveUser } from "@/server/auth/effective-user";
import type { TaskDTO } from "@/types/tasks";
import { COMPANY_LABEL, COMPANY_SLUG } from "@/lib/dispatch/company";
import { openScope } from "./scope";

export interface DispatchBrief extends Brief {
  client: { slug: string; name: string };
}

function toBriefTask(t: TaskDTO, userId: string): BriefTask {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    dueDate: t.dueDate,
    startedAt: t.startedAt,
    createdAt: t.createdAt,
    assignees: t.assignees.map((a) => a.name),
    mine: t.assignees.some((a) => a.id === userId),
    flagged: Boolean(t.flag),
    blocked: Boolean(t.blockedReason),
    subtaskCount: t.subtaskCount,
    subtaskDoneCount: t.subtaskDoneCount,
    release: t.release ? (t.release.displayVersion ?? t.release.version) : null,
    clientSlug: t.client.slug,
  };
}

export async function getDispatchBrief(
  user: EffectiveUser,
  opts: { clientSlug: string; taskId?: string | null },
  now: Date = new Date(),
): Promise<DispatchBrief> {
  const scope = await openScope(user, { slug: opts.clientSlug }, "web");
  const { listTasks, getTask } = await import("@/server/tasks");
  const { listReleases } = await import("@/server/releases");
  if (scope.company) return companyBrief(user, scope.client.name, listTasks, now);
  const [open, done, releases] = await Promise.all([
    listTasks(user, { clientId: scope.client.id, openOnly: true, limit: 500 }),
    listTasks(user, { clientId: scope.client.id, status: "DONE", doneWithinDays: 7, limit: 200 }),
    listReleases(user, scope.client.id),
  ]);

  let focus: BriefTask | null = null;
  if (opts.taskId) {
    const found = [...open, ...done].find((t) => t.id === opts.taskId);
    // A task not in those lists (a subtask, or done a while ago): fetched on its own, and only
    // used when it's on this client (getTask checks the person can see it at all).
    const task = found ?? (await getTask(user, opts.taskId).catch(() => null));
    if (task && task.client.id === scope.client.id) focus = toBriefTask(task, user.id);
  }

  const brief = buildBrief({
    now,
    clientName: scope.client.name,
    isAdmin: scope.isAdmin,
    open: open.map((t) => toBriefTask(t, user.id)),
    doneThisWeek: done.map((t) => toBriefTask(t, user.id)),
    releases: releases.map((r) => ({
      version: r.displayVersion || r.version,
      startDate: r.startDate,
      endDate: r.endDate,
      done: r.doneCount,
      total: r.taskCount,
    })),
    focus,
  });
  return { ...brief, client: { slug: scope.client.slug, name: scope.client.name } };
}

/**
 * The brief for a whole-company chat (§346): the same working-out over every client's tasks,
 * worded for the company rather than one client. No releases: those belong to a client.
 */
async function companyBrief(
  user: EffectiveUser,
  name: string,
  listTasks: typeof import("@/server/tasks").listTasks,
  now: Date,
): Promise<DispatchBrief> {
  const [open, done] = await Promise.all([
    listTasks(user, { openOnly: true, limit: 5000 }),
    listTasks(user, { status: "DONE", doneWithinDays: 7, limit: 500 }),
  ]);
  const brief = buildBrief({
    now,
    clientName: name,
    isAdmin: true,
    open: open.map((t) => toBriefTask(t, user.id)),
    doneThisWeek: done.map((t) => toBriefTask(t, user.id)),
    releases: [],
    focus: null,
  });
  const company = (text: string) => text.replace(/on this client/g, "across the company").replace(/this client/g, "the company");
  return {
    ...brief,
    stats: brief.stats.map((st) => ({ ...st, prompt: company(st.prompt) })),
    suggestions: brief.suggestions.map((sg) => ({ ...sg, prompt: company(sg.prompt), title: company(sg.title), reason: company(sg.reason) })),
    client: { slug: COMPANY_SLUG, name: COMPANY_LABEL },
  };
}
