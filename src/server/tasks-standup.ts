// Daily standups + DevOps roll-up.
//
// Devs push an AM "Doing" (+ Monday "This week") and a PM "Done" update; each
// posts to the involved clients' internal Slack channels, and to each
// client's linked external (Slack Connect) channel at the same time. The DevOps lead
// (tasks.publish) publishes one consolidated roll-up to the master channel once
// everyone's pushed. Slack posting is best-effort/fire-and-forget — a missing
// token or channel never fails the request (mirrors onboarding-notify.ts).

import { columnNameFor, parseBoardColumns } from "@/lib/tasks/board-columns";
import { reportOwnerIds, type ReportTask } from "@/lib/standup-report";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { groupTasksForDay, type StandupGroupsFor } from "@/lib/wiki-standups";
import {
  type EffectiveUser,
  assertCanPublishTaskRollup,
} from "@/server/auth/effective-user";
import { assignedClientIds, listTasks } from "@/server/tasks";
import { weekPlanForClient, weekPlanLine } from "@/lib/tasks/week-plan";
import { rankPlanQueue } from "@/lib/tasks/plan-match";
import { getSlackBotToken, postMessage, deleteMessage } from "@/server/slack/client";
import {
  buildRollupCard,
  buildStandupCard,
  buildDailyUpdatesCard,
  type DailyUpdateProject,
  type StandupTaskCardInput,
} from "@/server/slack/blocks";
import { assertDailyUpdateCooldown } from "@/server/slack-cooldown";
import { notifyClientsOfStandup } from "@/server/push/client-notifications";
import { TEAM_ROSTER } from "@/server/team-roster";
import type {
  TaskDTO,
  MyDayDTO,
  DailyUpdateDTO,
  RollupRosterDTO,
  RollupDevStatus,
} from "@/types/tasks";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";

// Roll-up denominator = workspace members on the canonical dev roster — a stable
// count, independent of who currently holds assigned tasks.
const DEV_EMAILS = new Set(
  TEAM_ROSTER.filter((e) => e.kind === "dev").map((e) => e.email.toLowerCase()),
);

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

// ─── Date helpers (all UTC) ─────────────────────────────────────────────────

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function parseWorkDate(dateStr?: string): Date {
  const base = dateStr ? new Date(dateStr) : new Date();
  return startOfUtcDay(base);
}

function nextUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}

/** Monday (inclusive) → next Monday (exclusive) for the week containing `d`. */
function isoWeekRange(d: Date): { start: Date; end: Date } {
  const day = d.getUTCDay(); // 0 Sun … 6 Sat
  const sinceMonday = (day + 6) % 7;
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 7));
  return { start, end };
}

function isMonday(d: Date): boolean {
  return d.getUTCDay() === 1;
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ─── Task partitioning ──────────────────────────────────────────────────────

function isDoneOn(task: TaskDTO, workDate: Date): boolean {
  if (task.status !== "DONE" || !task.completedAt) return false;
  const c = new Date(task.completedAt);
  return c >= workDate && c < nextUtcDay(workDate);
}

function partition(tasks: TaskDTO[], workDate: Date) {
  // `doing` stays INCLUSIVE of In Review — My Day renders it as one "Doing" list
  // and narrowing it would silently drop those cards off the dev's own view.
  // `active` / `inReview` are the finer split the Slack standup needs: reporting
  // unreviewed work as finished is what made the updates misleading.
  const active = tasks.filter((t) => t.status === "DOING");
  const inReview = tasks.filter((t) => t.status === "IN_REVIEW" || t.status === "UI_DONE");
  const doing = [...active, ...inReview];
  const done = tasks.filter((t) => isDoneOn(t, workDate));
  const upcoming = tasks.filter((t) => t.status === "TODO" || t.status === "BACKLOG");
  return { doing, active, inReview, done, upcoming };
}

function dueThisWeek(tasks: TaskDTO[], workDate: Date): TaskDTO[] {
  const { start, end } = isoWeekRange(workDate);
  return tasks.filter((t) => {
    if (t.status === "DONE" || !t.dueDate) return false;
    const due = new Date(t.dueDate);
    return due >= start && due < end;
  });
}

function suggestWeekPlan(tasks: TaskDTO[], workDate: Date): string {
  const due = dueThisWeek(tasks, workDate);
  if (due.length === 0) return "";
  return due.map((t) => weekPlanLine(t.title, t.client.name)).join("\n");
}

// ─── DTO mapping ────────────────────────────────────────────────────────────

type DailyUpdateRow = {
  id: string;
  workDate: Date;
  amPushedAt: Date | null;
  pmPushedAt: Date | null;
  weekPlan: string | null;
  note: string | null;
};

function updateToDTO(row: DailyUpdateRow | null, workDate: Date): DailyUpdateDTO {
  return {
    id: row?.id ?? null,
    workDate: workDate.toISOString(),
    amPushedAt: row?.amPushedAt ? row.amPushedAt.toISOString() : null,
    pmPushedAt: row?.pmPushedAt ? row.pmPushedAt.toISOString() : null,
    weekPlan: row?.weekPlan ?? null,
    note: row?.note ?? null,
  };
}

// ─── My Day ─────────────────────────────────────────────────────────────────

export async function getMyDay(user: EffectiveUser, dateStr?: string): Promise<MyDayDTO> {
  const workDate = parseWorkDate(dateStr);

  const tasks = await listTasks(user, { assigneeId: "me" });
  const { doing, done, upcoming } = partition(tasks, workDate);

  const [row, fromPlan, posted] = await Promise.all([
    prisma.dailyUpdate.findUnique({
      where: { userId_workDate: { userId: user.id, workDate } },
    }),
    loadFromPlan(user, tasks),
    // The same read postStandupToSlack makes, so the preview is what goes out.
    listTasks(user, { assigneeId: "me", includeSubtasks: true }),
  ]);
  const posting = partition(posted, workDate);

  return {
    date: workDate.toISOString(),
    isMonday: isMonday(workDate),
    update: updateToDTO(row, workDate),
    suggestedWeekPlan: suggestWeekPlan(tasks, workDate),
    doing,
    done,
    upcoming,
    posting: { doing: posting.doing, done: posting.done },
    fromPlan: fromPlan.tasks,
    fromPlanTotal: fromPlan.total,
  };
}

// ─── Push a daily update ────────────────────────────────────────────────────

/**
 * The per-client snapshot of what a phase reports — see `DailyUpdate.amSnapshot`.
 * Best-effort: a failure here must never stop a standup from being pushed, so it
 * returns `Prisma.DbNull` (no snapshot) rather than throwing.
 */
/** How many planned tasks My Day carries. The list shows a few; the rest are a click away. */
const FROM_PLAN_LIMIT = 30;

/**
 * Planned work nobody has picked up, on the clients this developer works on.
 *
 * ⚠️ This is the gap the October 2026 audit found: 55 of Fellas' 55 open planned tasks and
 * 48 of Wedge's 49 had no assignee, so they never appeared on anyone's "Up next" — and a
 * developer's only quick way to report today's work was to create a NEW task, which is
 * how 583 of a month's ~720 completed tasks came to be made and closed the same day,
 * outside the plan. Showing the planned tasks where the day starts is the fix.
 *
 * "This developer's clients" = their explicit assignments (ClientAssignment / Code
 * placements) plus any client they hold a task on — an admin with `seeAllClients` would
 * otherwise be offered every client's backlog.
 */
async function loadFromPlan(
  user: EffectiveUser,
  myTasks: TaskDTO[],
): Promise<{ tasks: TaskDTO[]; total: number }> {
  const clientIds = new Set(await assignedClientIds(user));
  for (const t of myTasks) clientIds.add(t.client.id);
  if (clientIds.size === 0) return { tasks: [], total: 0 };
  const planned = await listTasks(user, {
    clientIds: [...clientIds],
    unassignedOnly: true,
    plannedOnly: true,
    openOnly: true,
  });
  const ranked = rankPlanQueue(planned);
  return { tasks: ranked.slice(0, FROM_PLAN_LIMIT), total: ranked.length };
}

async function buildStandupSnapshot(
  user: EffectiveUser,
  workDate: Date,
  now: Date,
  targetFilter: Set<string> | null,
): Promise<Prisma.InputJsonValue | typeof Prisma.DbNull> {
  try {
    const tasks = await listTasks(user, { assigneeId: "me", includeSubtasks: true });
    const parentIds = Array.from(
      new Set(tasks.map((t) => t.parentId).filter((id): id is string => Boolean(id))),
    );
    const parents = parentIds.length
      ? await prisma.task.findMany({
          where: { id: { in: parentIds }, workspaceId: user.workspaceId },
          select: { id: true, title: true },
        })
      : [];
    const parentTitle = new Map(parents.map((p) => [p.id, p.title]));

    const byClient = new Map<string, typeof tasks>();
    for (const t of tasks) {
      if (targetFilter && !targetFilter.has(t.client.id)) continue;
      const list = byClient.get(t.client.id) ?? [];
      list.push(t);
      byClient.set(t.client.id, list);
    }

    const clients: Record<string, StandupGroupsFor> = {};
    for (const [clientId, list] of byClient) {
      const groups = groupTasksForDay(
        list.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          completedAt: t.completedAt,
          parentTitle: t.parentId ? (parentTitle.get(t.parentId) ?? null) : null,
        })),
        workDate,
      );
      if (groups.inProgress.length + groups.inReview.length + groups.doneToday.length > 0) {
        clients[clientId] = groups;
      }
    }
    return { v: 1, at: now.toISOString(), clients } as unknown as Prisma.InputJsonValue;
  } catch (err) {
    console.error("[tasks] standup snapshot failed — pushing without one", err);
    return Prisma.DbNull;
  }
}

export async function pushDailyUpdate(
  user: EffectiveUser,
  input: { phase: "AM" | "PM"; weekPlan?: string; note?: string; clientIds?: string[] },
): Promise<DailyUpdateDTO> {
  const workDate = parseWorkDate();
  const now = new Date();
  await assertDailyUpdateCooldown(user, { phase: input.phase, workDate });

  // Which clients this update covers — drives per-client retainer-day accrual. Computed
  // independent of Slack (works with no bot token) and honours the composer's client picker,
  // so a deselected client accrues no day. AM = in-progress + in-review, PM = done + in-review
  // + still-in-progress, mirroring what each phase reports.
  const myTasks = await listTasks(user, { assigneeId: "me" });
  const { active, inReview, done } = partition(myTasks, workDate);
  const phaseTasks =
    input.phase === "AM" ? [...active, ...inReview] : [...done, ...inReview, ...active];
  const targetFilter =
    input.clientIds && input.clientIds.length > 0 ? new Set(input.clientIds) : null;
  const involvedClientIds = Array.from(
    new Set(
      phaseTasks.map((t) => t.client.id).filter((id) => !targetFilter || targetFilter.has(id)),
    ),
  );

  // Read the existing row once: the PM "all-in" nudge needs the prior pmPushedAt, and we union
  // today's involved clients with what an earlier phase already recorded (AM+PM = one day).
  const existing = await prisma.dailyUpdate.findUnique({
    where: { userId_workDate: { userId: user.id, workDate } },
    select: { pmPushedAt: true, involvedClientIds: true },
  });
  const prior = input.phase === "PM" ? existing : null;
  const mergedInvolved = Array.from(
    new Set([...(existing?.involvedClientIds ?? []), ...involvedClientIds]),
  );

  // ⚠️ Save what this phase REPORTED, per client, so the client wiki can show a
  // past day as it was sent rather than rebuilding it from today's board. Built
  // with subtasks included (as the Slack post is) and the composer's client
  // filter applied, via the same grouping rule the wiki reads back with.
  const snapshot = await buildStandupSnapshot(user, workDate, now, targetFilter);

  // Persist the push log + editable fields.
  const phaseField =
    input.phase === "AM"
      ? { amPushedAt: now, amSnapshot: snapshot }
      : { pmPushedAt: now, pmSnapshot: snapshot };
  const row = await prisma.dailyUpdate.upsert({
    where: { userId_workDate: { userId: user.id, workDate } },
    create: {
      workspaceId: user.workspaceId,
      userId: user.id,
      workDate,
      ...phaseField,
      weekPlan: input.weekPlan ?? null,
      note: input.note ?? null,
      involvedClientIds: mergedInvolved,
    },
    update: {
      ...phaseField,
      ...(input.weekPlan !== undefined ? { weekPlan: input.weekPlan } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      involvedClientIds: mergedInvolved,
    },
  });

  // Build + post the Slack messages from live task state. Awaited so we can
  // report back how many channels actually received a post (honest UI feedback:
  // a push with nothing to say shouldn't claim "Pushed to Slack"). Best-effort —
  // a Slack failure never fails the request.
  const { posted, failures: slackFailures } = await postStandupToSlack(user, workDate, input).catch(
    (err) => {
      console.error("[tasks] standup Slack post failed", err);
      return { posted: 0, failures: [] as string[] };
    },
  );

  // Tell the client's own phones, once per client per phase per day. Slack
  // already carries this to clients who have a Connect channel linked; this is
  // for the ones who live in the app instead.
  //
  // ⚠️ `involvedClientIds`, not `mergedInvolved` — the merged list unions what an
  // earlier phase recorded, so it would push an afternoon update to a client this
  // developer did no afternoon work for.
  //
  // ⚠️ Fire-and-forget, exactly like the Slack post and the all-in ping below. A
  // developer's standup must never fail because a client's phone did.
  void notifyClientsOfStandup({
    workspaceId: user.workspaceId,
    clientIds: involvedClientIds,
    phase: input.phase,
    workDate,
  }).catch((err) => console.error("[tasks] client standup push failed", err));

  // If this PM push is the one that completes the whole dev roster, nudge the lead once.
  if (input.phase === "PM" && !prior?.pmPushedAt) {
    void maybePingAllIn(user.workspaceId, workDate).catch((err) =>
      console.error("[tasks] all-in ping failed", err),
    );
  }

  return { ...updateToDTO(row, workDate), posted, slackFailures };
}

/** Retract today's standup for a phase: delete the posted Slack messages
 *  (chat.delete, best-effort) and clear the phase timestamp so the dev's pill
 *  resets to un-pushed. Only touches messages this user posted today. */
export async function deleteStandupUpdate(
  user: EffectiveUser,
  phase: "AM" | "PM",
): Promise<DailyUpdateDTO> {
  const workDate = parseWorkDate();
  const kind = phase === "AM" ? "STANDUP_AM" : "STANDUP_PM";

  const refs = await prisma.slackMessageRef.findMany({
    where: {
      workspaceId: user.workspaceId,
      postedById: user.id,
      kind,
      createdAt: { gte: workDate },
    },
    select: { id: true, channelId: true, messageTs: true },
  });

  if (refs.length > 0) {
    const ws = await prisma.workspace.findUnique({
      where: { id: user.workspaceId },
      select: { slackBotToken: true, slackBotTokenEncrypted: true },
    });
    const botToken = getSlackBotToken(ws);
    if (botToken) {
      await Promise.all(
        refs.map((r) =>
          deleteMessage(botToken, { channel: r.channelId, ts: r.messageTs }).catch(() => undefined),
        ),
      );
    }
    await prisma.slackMessageRef.deleteMany({ where: { id: { in: refs.map((r) => r.id) } } });
  }

  // Clear the phase timestamp so the AM/PM pill flips back to un-pushed.
  const existing = await prisma.dailyUpdate.findUnique({
    where: { userId_workDate: { userId: user.id, workDate } },
  });
  const row = existing
    ? await prisma.dailyUpdate.update({
        where: { userId_workDate: { userId: user.id, workDate } },
        // ⚠️ The snapshot goes with the stamp. A retracted update must not be
        // readable from the client wiki's history afterwards.
        data:
          phase === "AM"
            ? { amPushedAt: null, amSnapshot: Prisma.DbNull }
            : { pmPushedAt: null, pmSnapshot: Prisma.DbNull },
      })
    : null;

  return updateToDTO(row, workDate);
}

/** Post the standup to each involved client's internal channel, and its linked
 *  external (Slack Connect) channel if one is set. Returns the number of
 *  channels a message was posted to (0 = nothing to say / no channel). */
async function postStandupToSlack(
  user: EffectiveUser,
  workDate: Date,
  input: { phase: "AM" | "PM"; weekPlan?: string; note?: string; clientIds?: string[] },
): Promise<{ posted: number; failures: string[] }> {
  const ws = await prisma.workspace.findUnique({
    where: { id: user.workspaceId },
    select: { slackBotToken: true, slackBotTokenEncrypted: true },
  });
  const botToken = getSlackBotToken(ws);
  if (!botToken) return { posted: 0, failures: [] };

  const tasks = await listTasks(user, { assigneeId: "me", includeSubtasks: true });
  const { active, inReview, done } = partition(tasks, workDate);

  /**
   * What each phase reports, as ordered groups.
   *
   * AM — what's moving, then what's sitting with a reviewer.
   * PM — what shipped, then what's waiting on sign-off, then what's still in
   * flight. The PM update used to be the `done` list alone, so an end-of-day
   * post said nothing about work in progress; and In Review was folded into
   * "in progress"/"done" depending on the phase, which reported unreviewed work
   * as finished. Sign-off is now its own line and never counts as done.
   */
  const allGroups: Array<{ label: string; tasks: TaskDTO[] }> =
    input.phase === "AM"
      ? [
          { label: "In progress", tasks: active },
          { label: "In review — waiting on sign-off", tasks: inReview },
        ]
      : [
          { label: "Done today", tasks: done },
          { label: "In review — waiting on sign-off", tasks: inReview },
          { label: "Still in progress", tasks: active },
        ];

  // Target filter — when the dev picked specific clients in the composer, drop
  // every other client's tasks up front so the fan-out, the "nothing to say"
  // check and the cards all reflect the selection. Absent/empty = no filter.
  const targetClients =
    input.clientIds && input.clientIds.length > 0 ? new Set(input.clientIds) : null;
  const groups = targetClients
    ? allGroups.map((g) => ({ ...g, tasks: g.tasks.filter((t) => targetClients.has(t.client.id)) }))
    : allGroups;

  // Everything referenced by any group — drives the client fan-out, the parent
  // title lookup and the "nothing to say" check, so a task can't be posted to a
  // channel we never resolved.
  const sectionTasks = groups.flatMap((g) => g.tasks);

  // Resolve parent titles so an updated subtask reads "Parent → Subtask" in the card
  // (rather than a bare subtask title with no context).
  const parentIds = Array.from(
    new Set(sectionTasks.map((t) => t.parentId).filter((id): id is string => Boolean(id))),
  );
  const parentRows = parentIds.length
    ? await prisma.task.findMany({
        where: { id: { in: parentIds }, workspaceId: user.workspaceId },
        select: { id: true, title: true },
      })
    : [];
  const parentTitleById = new Map(parentRows.map((p) => [p.id, p.title]));
  if (sectionTasks.length === 0 && !(input.phase === "AM" && isMonday(workDate) && input.weekPlan)) {
    return { posted: 0, failures: [] }; // nothing to say
  }

  // Resolve each involved client's channels — prefer the new dual-channel field
  // (slackInternalChannelId), fall back to the legacy single channel. If a
  // Slack Connect external channel is linked, the standup goes out to both at
  // the same time.
  const clientIds = Array.from(new Set(sectionTasks.map((t) => t.client.id)));
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId: user.workspaceId, id: { in: clientIds } },
    select: {
      id: true,
      slug: true,
      slackChannelId: true,
      slackInternalChannelId: true,
      slackExternalChannelId: true,
      taskBoardColumns: true,
    },
  });
  const columnsByClient = new Map(clients.map((c) => [c.id, parseBoardColumns(c.taskBoardColumns)] as const));
  const channelByClient = new Map(
    clients.map((c) => [c.id, c.slackInternalChannelId ?? c.slackChannelId] as const),
  );
  const externalChannelByClient = new Map(clients.map((c) => [c.id, c.slackExternalChannelId] as const));

  // Every client this person has work for, not only those being posted to: the plan names them all.
  const nameByClient = new Map(tasks.map((t) => [t.client.id, t.client.name] as const));

  const who = user.name?.trim() || user.email;
  const weekday = WEEKDAYS[workDate.getUTCDay()];
  const workdayLabel = `${weekday} ${ymd(workDate)}`;
  const isMon = isMonday(workDate);

  let postedCount = 0;
  const failures: string[] = [];
  for (const clientId of clientIds) {
    const channel = channelByClient.get(clientId);
    if (!channel) continue;
    const mine = sectionTasks.filter((t) => t.client.id === clientId);
    if (mine.length === 0 && !(input.phase === "AM" && isMon && input.weekPlan?.trim())) {
      continue;
    }

    // Clean list card — no per-task Slack actions, so no SlackMessageRef rows
    // to pre-mint. The single "View board" button covers "open in Foundry".
    const toCardTask = (t: TaskDTO): StandupTaskCardInput => ({
      taskId: t.id,
      title: t.title,
      parentTitle: t.parentId ? parentTitleById.get(t.parentId) ?? "Task" : null,
      parentId: t.parentId,
      clientName: t.client.name,
      clientSlug: t.client.slug,
      blockName: t.featureBlock?.name ?? null,
      columnName: columnNameFor(t, columnsByClient.get(t.client.id) ?? []),
      dueDate: t.dueDate ? t.dueDate.slice(0, 10) : null,
      status: t.status,
      description: t.description,
    });
    // Each group lays its own subtasks out under their parent (taskListText → toRows), so
    // a parent is never dropped from one group because its subtask finished in another.
    // It used to be: a subtask done today removed its still-running parent from
    // "Still in progress" altogether.
    const cardSections = groups
      .map((g) => ({
        label: g.label,
        tasks: g.tasks.filter((t) => t.client.id === clientId).map(toCardTask),
      }))
      .filter((g) => g.tasks.length > 0);

    const card = buildStandupCard({
      phase: input.phase,
      who,
      workdayLabel,
      weekPlan: isMon ? weekPlanForClient(input.weekPlan, nameByClient.get(clientId) ?? "", [...nameByClient.values()]) : null,
      note: input.note ?? null,
      tasks: cardSections.flatMap((g) => g.tasks),
      sections: cardSections,
    });

    // Post to the internal channel and, when linked, the client's external
    // (Slack Connect) channel at the same time.
    const externalChannel = externalChannelByClient.get(clientId);
    const targets = Array.from(new Set([channel, ...(externalChannel ? [externalChannel] : [])]));

    for (const target of targets) {
      const result = await postMessage(botToken, {
        channel: target,
        text: card.text,
        blocks: card.blocks,
      });
      if (result.ok && result.data.ts) {
        postedCount += 1;
        // Record the posted message so the dev can retract this update later
        // (chat.delete). taskId is null — this is a per-channel standup card, not a
        // per-task ref. Best-effort; a fresh post always has a unique ts.
        await prisma.slackMessageRef
          .create({
            data: {
              workspaceId: user.workspaceId,
              channelId: target,
              messageTs: result.data.ts,
              taskId: null,
              kind: input.phase === "AM" ? "STANDUP_AM" : "STANDUP_PM",
              postedById: user.id,
            },
          })
          .catch(() => undefined);
      } else {
        // Surface the failure instead of swallowing it — the usual culprit is the bot not
        // being a member of a Slack Connect (external) channel ("not_in_channel").
        const reason = result.ok ? "no message ts returned" : result.error || "unknown error";
        const isExternal = target === externalChannel && target !== channel;
        console.error("[standup] Slack post failed", { clientId, target, external: isExternal, reason });
        const client = nameByClient.get(clientId) ?? "a client";
        failures.push(`${client}'s ${isExternal ? "external" : "internal"} channel (${reason})`);
      }
    }
  }

  // Bump the workspace's lastSlackPostAt diagnostic so the Settings page
  // shows the integration is alive.
  if (postedCount > 0) {
    await prisma.workspace.update({
      where: { id: user.workspaceId },
      data: { lastSlackPostAt: new Date() },
    }).catch(() => undefined);
  }

  return { posted: postedCount, failures: Array.from(new Set(failures)) };
}

/** Short random id for the placeholder messageTs — collision-resistant within the
 *  channel's row count. Replaced with the real Slack ts after chat.postMessage.
 *  Exported so the ad-hoc Slack-push module (slack-updates.ts) reuses the same
 *  placeholder scheme. */
export function cryptoRandomId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The DevOps roll-up channel: the routed "tasks.rollup" channel, falling back to
 *  the legacy single summary channel. Shared by the standup nudge, publishRollup,
 *  and the ad-hoc broadcast/project-update cross-post. */
export function resolveRollupChannel(
  ws: { channelRoutes: unknown; slackSummaryChannelId: string | null } | null,
): string | null {
  const routes = (ws?.channelRoutes as Record<string, string> | null) ?? null;
  return routes?.["tasks.rollup"] ?? ws?.slackSummaryChannelId ?? null;
}

/** The daily PM-updates channel: the routed "tasks.updates" channel (Settings →
 *  Integrations "Daily PM updates" route). Distinct from the client-grouped
 *  roll-up channel — this is the dev-grouped end-of-day compilation (#updates).
 *  Returns null when unconfigured so the caller can prompt the admin to set it. */
export function resolveUpdatesChannel(
  ws: { channelRoutes: unknown } | null,
): string | null {
  const routes = (ws?.channelRoutes as Record<string, string> | null) ?? null;
  return routes?.["tasks.updates"] ?? null;
}

/** One-off nudge to the roll-up channel the moment every dev's PM update is in.
 *  Exported so an EOD push made via the Tasks-page composer (slack-updates.ts)
 *  also fires the nudge when it completes the roster. */
export async function maybePingAllIn(workspaceId: string, workDate: Date): Promise<void> {
  const devIds = await getDeveloperUserIds(workspaceId);
  if (devIds.length === 0) return;
  const pushed = await prisma.dailyUpdate.count({
    where: { workspaceId, workDate, userId: { in: devIds }, pmPushedAt: { not: null } },
  });
  if (pushed < devIds.length) return; // not everyone in yet

  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      slackBotToken: true,
      slackBotTokenEncrypted: true,
      channelRoutes: true,
      slackSummaryChannelId: true,
    },
  });
  const botToken = getSlackBotToken(ws);
  const channel = resolveRollupChannel(ws);
  if (!botToken || !channel) return;
  await postMessage(botToken, {
    channel,
    text: `:tada: All ${devIds.length} developers have posted their end-of-day update. The daily roll-up is ready to publish.`,
  });
}

// ─── DevOps roll-up ─────────────────────────────────────────────────────────

/** Roll-up denominator: workspace members on the dev roster (assignment-independent).
 *  Exported so the analytics aggregator can reuse the exact same roster definition. */
export async function getDeveloperUserIds(workspaceId: string): Promise<string[]> {
  // ACTIVE only — a leaver must not count as "hasn't pushed a standup".
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { userId: true, user: { select: { email: true } } },
  });
  return members.filter((m) => DEV_EMAILS.has(m.user.email.toLowerCase())).map((m) => m.userId);
}

/** Tally how many of `tasks` each dev (in devIds) is assigned to (m-n + legacy). */
function tallyByAssignee(
  tasks: { assigneeId: string | null; assignees: { id: string }[] }[],
  devIds: string[],
): Map<string, number> {
  const devSet = new Set(devIds);
  const counts = new Map<string, number>();
  for (const t of tasks) {
    const ids = new Set<string>(t.assignees.map((a) => a.id));
    if (t.assigneeId) ids.add(t.assigneeId);
    for (const id of ids) if (devSet.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export async function getRollupRoster(user: EffectiveUser): Promise<RollupRosterDTO> {
  assertCanPublishTaskRollup(user);
  const workDate = parseWorkDate();
  const devIds = await getDeveloperUserIds(user.workspaceId);

  if (devIds.length === 0) {
    return { date: workDate.toISOString(), allPushed: false, devs: [] };
  }

  const assigneeFilter = [
    { assignees: { some: { id: { in: devIds } } } },
    { assigneeId: { in: devIds } },
  ];
  const [users, updates, doingTasks, doneTasks] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: devIds } },
      select: { id: true, name: true, email: true, avatarUrl: true },
    }),
    prisma.dailyUpdate.findMany({
      where: { workspaceId: user.workspaceId, workDate, userId: { in: devIds } },
      select: { userId: true, amPushedAt: true, pmPushedAt: true },
    }),
    prisma.task.findMany({
      where: { workspaceId: user.workspaceId, archivedAt: null, status: { in: ["DOING", "IN_REVIEW", "UI_DONE"] }, OR: assigneeFilter },
      select: { assigneeId: true, assignees: { select: { id: true } } },
    }),
    prisma.task.findMany({
      where: {
        workspaceId: user.workspaceId,
        status: "DONE",
        completedAt: { gte: workDate, lt: nextUtcDay(workDate) },
        OR: assigneeFilter,
      },
      select: { assigneeId: true, assignees: { select: { id: true } } },
    }),
  ]);

  const updateByUser = new Map(updates.map((u) => [u.userId, u]));
  const doingByUser = tallyByAssignee(doingTasks, devIds);
  const doneByUser = tallyByAssignee(doneTasks, devIds);

  const devs: RollupDevStatus[] = users
    .map((u) => {
      const up = updateByUser.get(u.id);
      return {
        user: { id: u.id, name: u.name?.trim() || u.email, avatarUrl: u.avatarUrl },
        amPushedAt: up?.amPushedAt ? up.amPushedAt.toISOString() : null,
        pmPushedAt: up?.pmPushedAt ? up.pmPushedAt.toISOString() : null,
        doingCount: doingByUser.get(u.id) ?? 0,
        doneCount: doneByUser.get(u.id) ?? 0,
      };
    })
    .sort((a, b) => a.user.name.localeCompare(b.user.name));

  const allPushed = devs.length > 0 && devs.every((d) => d.pmPushedAt !== null);
  return { date: workDate.toISOString(), allPushed, devs };
}

export async function publishRollup(
  user: EffectiveUser,
  opts: { override?: boolean } = {},
): Promise<{ ok: boolean; posted: boolean; channel: string | null; clientCount: number; taskCount: number }> {
  assertCanPublishTaskRollup(user);
  const workDate = parseWorkDate();

  const roster = await getRollupRoster(user);
  if (!roster.allPushed && !opts.override) {
    const err = new Error("Not all developers have pushed their end-of-day update yet.");
    (err as unknown as { status: number }).status = 409;
    throw err;
  }

  const ws = await prisma.workspace.findUnique({
    where: { id: user.workspaceId },
    select: {
      slackBotToken: true,
      slackBotTokenEncrypted: true,
      channelRoutes: true,
      slackSummaryChannelId: true,
    },
  });
  const botToken = getSlackBotToken(ws);
  const channel = resolveRollupChannel(ws);

  // Everything completed today, grouped by client.
  const doneTasks = await prisma.task.findMany({
    where: {
      workspaceId: user.workspaceId,
      status: "DONE",
      completedAt: { gte: workDate, lt: nextUtcDay(workDate) },
    },
    include: {
      client: { select: { name: true } },
      assignee: { select: { name: true, email: true } },
      assignees: { select: { name: true, email: true } },
    },
    orderBy: [{ clientId: "asc" }, { completedAt: "asc" }],
  });

  // Need slug for the per-client "View board" deep link — re-fetch with client.slug.
  const groups = new Map<string, { clientName: string; clientSlug: string; tasks: { title: string; assignee: string | null; taskId: string }[] }>();
  for (const t of doneTasks) {
    const names = t.assignees.map((a) => a.name?.trim() || a.email);
    if (names.length === 0 && t.assignee) names.push(t.assignee.name?.trim() || t.assignee.email);
    const who = names.length ? names.join(", ") : null;
    const existing = groups.get(t.clientId);
    if (existing) {
      existing.tasks.push({ title: t.title, assignee: who, taskId: t.id });
    } else {
      groups.set(t.clientId, {
        clientName: t.client.name,
        // Slug is needed but our `include` above doesn't pull it; we patch below.
        clientSlug: "",
        tasks: [{ title: t.title, assignee: who, taskId: t.id }],
      });
    }
  }
  if (groups.size > 0) {
    // Resolve slugs in one query.
    const clientRows = await prisma.workspaceClient.findMany({
      where: { id: { in: Array.from(groups.keys()) } },
      select: { id: true, slug: true },
    });
    for (const row of clientRows) {
      const group = groups.get(row.id);
      if (group) group.clientSlug = row.slug;
    }
  }

  let posted = false;
  if (botToken && channel) {
    const card = buildRollupCard({
      dateLabel: ymd(workDate),
      groups: Array.from(groups.values()),
    });
    const result = await postMessage(botToken, { channel, text: card.text, blocks: card.blocks });
    posted = result.ok;
    if (posted) {
      await prisma.workspace.update({
        where: { id: user.workspaceId },
        data: { lastSlackPostAt: new Date() },
      }).catch(() => undefined);
    }
  }

  return {
    ok: true,
    posted,
    channel,
    clientCount: groups.size,
    taskCount: doneTasks.length,
  };
}

export type DailyUpdatePhase = "AM" | "PM";

export interface DailyUpdatesResult {
  ok: boolean;
  /** Whether Slack took the message. */
  posted: boolean;
  phase: DailyUpdatePhase;
  channel: string | null;
  configured: boolean;
  devCount: number;
  taskCount: number;
}

/** Preview payload = the summary counts plus the project → developer breakdown
 *  the review modal renders before the admin confirms the send. */
export interface DailyUpdatesPreview extends Omit<DailyUpdatesResult, "posted"> {
  dateLabel: string;
  projects: DailyUpdateProject[];
  otherDevs: Array<{ name: string; note: string | null }>;
}

/**
 * Compile every developer's daily update grouped BY PROJECT first and then BY
 * DEVELOPER, and resolve the destination channel + bot token. Only devs who
 * have pushed the given phase's update today are included:
 *   • PM → each dev's tasks marked done today + their end-of-day note.
 *   • AM → each dev's in-progress tasks (Doing / In review) + their note.
 * Posts NOTHING — shared by the review preview and the actual publish so both
 * see identical data.
 */
async function compileDailyUpdates(
  user: EffectiveUser,
  phase: DailyUpdatePhase,
): Promise<{
  projects: DailyUpdateProject[];
  otherDevs: Array<{ name: string; note: string | null }>;
  devCount: number;
  taskCount: number;
  channel: string | null;
  botToken: string | null;
  workDate: Date;
}> {
  const workDate = parseWorkDate();
  const devIds = await getDeveloperUserIds(user.workspaceId);

  const ws = await prisma.workspace.findUnique({
    where: { id: user.workspaceId },
    select: { slackBotToken: true, slackBotTokenEncrypted: true, channelRoutes: true },
  });
  const botToken = getSlackBotToken(ws);
  const channel = resolveUpdatesChannel(ws);

  if (devIds.length === 0) {
    return { projects: [], otherDevs: [], devCount: 0, taskCount: 0, channel, botToken, workDate };
  }

  const ownedBy = (ids: string[]): Prisma.TaskWhereInput[] => [
    { assignees: { some: { id: { in: ids } } } },
    { assigneeId: { in: ids } },
  ];
  // A subtask nobody is assigned to belongs to whoever owns its parent (reportOwnerIds).
  // Most live subtasks predate inheriting the parent's assignees, so without this a
  // finished subtask is reported for nobody.
  const assigneeFilter: Prisma.TaskWhereInput[] = [
    ...ownedBy(devIds),
    { assigneeId: null, assignees: { none: {} }, parent: { OR: ownedBy(devIds) } },
  ];
  const inFlight: Prisma.TaskWhereInput = {
    status: { in: ["DOING", "IN_REVIEW", "UI_DONE"] },
    archivedAt: null,
  };
  // PM = what shipped today AND what is still moving — a multi-day task must still show
  // up at the end of the day, or a dev three days into one has nothing to report.
  // AM = what's in progress.
  const taskWhere: Prisma.TaskWhereInput =
    phase === "PM"
      ? { OR: [{ status: "DONE", completedAt: { gte: workDate, lt: nextUtcDay(workDate) } }, inFlight] }
      : inFlight;

  const [users, updates, tasks] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: devIds } },
      select: { id: true, name: true, email: true },
    }),
    // Only devs who've pushed this phase's update today.
    prisma.dailyUpdate.findMany({
      where: {
        workspaceId: user.workspaceId,
        workDate,
        userId: { in: devIds },
        ...(phase === "PM" ? { pmPushedAt: { not: null } } : { amPushedAt: { not: null } }),
      },
      select: { userId: true, note: true },
    }),
    prisma.task.findMany({
      where: { workspaceId: user.workspaceId, AND: [taskWhere, { OR: assigneeFilter }] },
      select: {
        id: true,
        title: true,
        status: true,
        parentId: true,
        assigneeId: true,
        assignees: { select: { id: true } },
        parent: { select: { title: true, assigneeId: true, assignees: { select: { id: true } } } },
        client: { select: { id: true, name: true, slug: true } },
      },
      orderBy: [{ completedAt: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const userById = new Map(users.map((u) => [u.id, u]));
  const noteByUser = new Map(updates.map((u) => [u.userId, u.note]));
  const pushedUserIds = updates.map((u) => u.userId);
  const pushedSet = new Set(pushedUserIds);

  // project (client) → dev → tasks. A task is fanned out to every assigned dev
  // (m-n + legacy single assignee) who has actually pushed this phase.
  type ProjectAcc = {
    clientName: string;
    clientSlug: string;
    devs: Map<string, { name: string; tasks: ReportTask[] }>;
  };
  const projectMap = new Map<string, ProjectAcc>();
  const devsWithTasks = new Set<string>();

  for (const t of tasks) {
    for (const id of reportOwnerIds(t)) {
      if (!pushedSet.has(id)) continue; // dev hasn't posted this phase → skip
      const row = userById.get(id);
      if (!row) continue;
      devsWithTasks.add(id);
      let proj = projectMap.get(t.client.id);
      if (!proj) {
        proj = { clientName: t.client.name, clientSlug: t.client.slug, devs: new Map() };
        projectMap.set(t.client.id, proj);
      }
      let dev = proj.devs.get(id);
      if (!dev) {
        dev = { name: row.name?.trim() || row.email, tasks: [] };
        proj.devs.set(id, dev);
      }
      dev.tasks.push({
        title: t.title,
        taskId: t.id,
        status: t.status,
        parentId: t.parentId,
        parentTitle: t.parent?.title ?? null,
      });
    }
  }

  // Sort projects by name; within each, devs by name, and attach each dev's note.
  const projects: DailyUpdateProject[] = Array.from(projectMap.values())
    .map((p) => ({
      clientName: p.clientName,
      clientSlug: p.clientSlug,
      devs: Array.from(p.devs.entries())
        .map(([userId, d]) => ({
          name: d.name,
          tasks: d.tasks,
          note: noteByUser.get(userId) ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.clientName.localeCompare(b.clientName));

  // Devs who pushed but landed in no project (no tasks this phase) — surface them
  // (with their note) so their participation isn't dropped from the report.
  const otherDevs = pushedUserIds
    .filter((id) => !devsWithTasks.has(id))
    .map((id) => {
      const row = userById.get(id);
      return row ? { name: row.name?.trim() || row.email, note: noteByUser.get(id) ?? null } : null;
    })
    .filter((d): d is { name: string; note: string | null } => d !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  const taskCount = projects.reduce(
    (n, p) => n + p.devs.reduce((m, d) => m + d.tasks.length, 0),
    0,
  );

  return {
    projects,
    otherDevs,
    devCount: pushedUserIds.length,
    taskCount,
    channel,
    botToken,
    workDate,
  };
}

/**
 * Review preview for the "Push to Slack" flow — compiles the same data
 * `publishDailyUpdates` would post, but sends nothing. Powers the confirmation
 * modal so the admin can eyeball each project's updates before they go out.
 */
export async function previewDailyUpdates(
  user: EffectiveUser,
  phase: DailyUpdatePhase,
): Promise<DailyUpdatesPreview> {
  assertCanPublishTaskRollup(user);
  const { projects, otherDevs, devCount, taskCount, channel, workDate } =
    await compileDailyUpdates(user, phase);
  return {
    ok: true,
    phase,
    channel,
    configured: Boolean(channel),
    devCount,
    taskCount,
    dateLabel: ymd(workDate),
    projects,
    otherDevs,
  };
}

/**
 * "Push to Slack" — compile every developer's daily update grouped BY PROJECT
 * then BY DEVELOPER and post ONE consolidated card to the dedicated updates
 * channel (Settings → Integrations `tasks.updates` route, i.e. #updates). PM
 * carries done-today tasks + notes; AM carries in-progress tasks + notes. Both
 * use the identical layout. Only devs who have pushed that phase today are
 * included. Best-effort Slack post; a missing token/channel never fails the
 * request — `configured: false` tells the UI to prompt setup.
 *
 * The posted card carries a "🗑 Delete update" button. We pre-mint a
 * `SlackMessageRef` (placeholder ts) so its id can be embedded in that button,
 * then patch in the real message ts once Slack returns it — the interactivity
 * handler resolves the ref on click and runs chat.delete.
 */
export async function publishDailyUpdates(
  user: EffectiveUser,
  phase: DailyUpdatePhase,
): Promise<DailyUpdatesResult> {
  assertCanPublishTaskRollup(user);
  const { projects, otherDevs, devCount, taskCount, channel, botToken, workDate } =
    await compileDailyUpdates(user, phase);

  let posted = false;
  if (botToken && channel) {
    // Pre-mint the ref (placeholder ts) so the delete button can carry its id.
    const ref = await prisma.slackMessageRef.create({
      data: {
        workspaceId: user.workspaceId,
        channelId: channel,
        messageTs: cryptoRandomId(),
        taskId: null,
        kind: phase === "PM" ? "PM_UPDATES" : "AM_UPDATES",
        postedById: user.id,
      },
    });

    const card = buildDailyUpdatesCard({
      phase,
      dateLabel: ymd(workDate),
      projects,
      otherDevs,
      deleteRefId: ref.id,
    });
    const result = await postMessage(botToken, { channel, text: card.text, blocks: card.blocks });

    posted = result.ok;
    if (result.ok && result.data.ts) {
      // Swap the placeholder for the real ts so chat.delete targets the message.
      await prisma.slackMessageRef
        .update({ where: { id: ref.id }, data: { messageTs: result.data.ts } })
        .catch(() => undefined);
    } else {
      // Post failed — drop the orphan ref so it can't back a dead delete button.
      await prisma.slackMessageRef.delete({ where: { id: ref.id } }).catch(() => undefined);
    }

    if (posted) {
      await prisma.workspace
        .update({ where: { id: user.workspaceId }, data: { lastSlackPostAt: new Date() } })
        .catch(() => undefined);
    }
  }

  return {
    ok: true,
    posted,
    phase,
    channel,
    configured: Boolean(channel),
    devCount,
    taskCount,
  };
}
