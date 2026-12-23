/**
 * Demo Co (§366): Gitwork's own demo business inside the real app.
 *
 * The /demo pages are a separate, fully mocked copy of the app. This is the other kind of demo: a
 * real workspace, reached through the business switcher, where every page is the live code
 * reading invented data. A platform admin makes it from Settings → Labs → Platform; it's seeded
 * with clients, leads, tasks, meetings and commitments here, plus the Pulse scan, the Study and
 * the DevSignal candidates the demo seed routes write.
 *
 * Three rules keep it safe:
 *  - It's the only workspace marked `isDemo`, and the only one `resetDemoWorkspace` will delete.
 *  - Nothing in it can reach anyone: no Slack, Google or GitHub connection is made, and every
 *    email address is on an `.example` domain, which never resolves.
 *  - The demo seed routes write here, never into Gitwork's workspace, where invented clients would
 *    have reached Money, Dispatch, the knowledge index and the weekly emails.
 *
 * It may use the platform's AI keys (Gitwork's own demo, run by Gitwork), so Dispatch and the
 * other AI features can be shown. A customer business never can.
 */
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { recordAuditEntry } from "@/server/audit-log";
import { seedPulseDemo } from "@/server/demo-seeds/pulse";
import { seedStudyDemo } from "@/server/demo-seeds/study";
import { seedDevSignalDemo } from "@/server/devsignal/seed-demo";
import { deleteWorkspaceRows } from "@/server/platform/workspace-data";
import {
  DEMO_CLIENTS,
  DEMO_COMMITMENTS,
  DEMO_LEADS,
  DEMO_MEETINGS,
  DEMO_WORKSPACE_NAME,
  DEMO_WORKSPACE_SLUG,
  type DemoClientSpec,
  type DemoWorkspaceStatus,
} from "@/lib/demo-workspace-data";

export { DEMO_WORKSPACE_NAME, DEMO_WORKSPACE_SLUG, type DemoWorkspaceStatus };

const DAY = 86_400_000;

async function findDemo(): Promise<{ id: string } | null> {
  return prisma.workspace.findFirst({ where: { slug: DEMO_WORKSPACE_SLUG, isDemo: true }, select: { id: true } });
}

export async function getDemoWorkspaceStatus(userId: string | null): Promise<DemoWorkspaceStatus> {
  const demo = await findDemo();
  const member =
    demo && userId
      ? (await prisma.workspaceMember.count({ where: { workspaceId: demo.id, userId, ...ACTIVE_MEMBER } })) > 0
      : false;
  return { exists: Boolean(demo), id: demo?.id ?? null, name: DEMO_WORKSPACE_NAME, member };
}

/** The caller as a Super Admin of Demo Co, so it shows in their switcher. Brings back an archived one. */
async function addMember(workspaceId: string, userId: string): Promise<void> {
  await prisma.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId, userId } },
    create: { workspaceId, userId, role: "SUPER_ADMIN" },
    update: { role: "SUPER_ADMIN", archivedAt: null },
  });
}

/**
 * Demo Co's id, made and seeded if there isn't one. The demo seed routes call this for where to
 * write; the Platform console calls it to make the workspace. `actorId` is null when the server's
 * own key called a seed route, so nobody is added as a member then.
 */
export async function ensureDemoWorkspace(actorId: string | null): Promise<{ id: string; created: boolean }> {
  const existing = await findDemo();
  if (existing) {
    if (actorId) await addMember(existing.id, actorId);
    return { id: existing.id, created: false };
  }
  // The slug is reserved for the demo: a business that took it first is a conflict, not a demo.
  const taken = await prisma.workspace.findUnique({ where: { slug: DEMO_WORKSPACE_SLUG }, select: { id: true } });
  if (taken) throw new DemoWorkspaceError(`The "${DEMO_WORKSPACE_SLUG}" slug belongs to a real business, so Demo Co can't use it.`);

  const ws = await prisma.workspace.create({
    data: {
      name: DEMO_WORKSPACE_NAME,
      slug: DEMO_WORKSPACE_SLUG,
      isDemo: true,
      // Every module, so every page can be shown.
      modulesRestricted: false,
      platformAiKeysAllowed: true,
      onboardingRequired: false,
    },
    select: { id: true },
  });
  if (actorId) await addMember(ws.id, actorId);
  await seedDemoBusiness(ws.id, actorId);
  await seedPulseDemo(ws.id);
  await seedStudyDemo(ws.id);
  await seedDevSignalDemo(ws.id);
  if (actorId) {
    await recordAuditEntry({
      workspaceId: ws.id,
      actorId,
      action: "platform.demo.created",
      target: `workspace.${DEMO_WORKSPACE_SLUG}`,
    });
  }
  return { id: ws.id, created: true };
}

/**
 * Throw Demo Co away and make it again, for a clean demo. Only ever the workspace marked `isDemo`
 * with the demo's slug: the delete names both, so no other business can be reached from here.
 */
export async function resetDemoWorkspace(actorId: string): Promise<{ id: string }> {
  const demo = await findDemo();
  if (demo) {
    // Through the same deletion planner a business deletion uses (§430): about fifty models hold
    // a bare `workspaceId` with no relation, so a cascade from the Workspace row left their rows
    // (commitments, notifications, Dispatch, the knowledge index, API keys...) behind for good.
    // The suspended / exported-first rules are for real businesses and don't apply here.
    await prisma.$transaction(
      async (tx) => {
        const still = await tx.workspace.findFirst({ where: { id: demo.id, slug: DEMO_WORKSPACE_SLUG, isDemo: true }, select: { id: true } });
        if (!still) return;
        await deleteWorkspaceRows(tx, demo.id, { except: ["Workspace"] });
        await tx.workspace.deleteMany({ where: { id: demo.id, slug: DEMO_WORKSPACE_SLUG, isDemo: true } });
      },
      { maxWait: 10_000, timeout: 10 * 60_000 },
    );
  }
  const { id } = await ensureDemoWorkspace(actorId);
  return { id };
}

/**
 * What a demo seed route adds to its answer: where it wrote, and whether the caller is somewhere
 * else, so the button can say "switch to Demo Co" instead of opening a link that 404s.
 */
export function demoSeedTarget(demoId: string, actor: { workspaceId: string } | null): { workspaceId: string; elsewhere: boolean } {
  return { workspaceId: demoId, elsewhere: actor ? actor.workspaceId !== demoId : false };
}

export class DemoWorkspaceError extends Error {
  status = 409;
}

/**
 * The business itself: clients with their tasks (one blocked on the client, one overdue), two
 * leads with a follow-up each, two summarised calls with action items, and two commitments
 * suggested to the person who made it. Dates are relative to now, so the demo is never stale.
 */
export async function seedDemoBusiness(workspaceId: string, ownerId: string | null, now = new Date()): Promise<void> {
  const at = (days: number) => new Date(now.getTime() + days * DAY);

  for (const spec of DEMO_CLIENTS) {
    const client = await createClient(workspaceId, spec);
    let order = 0;
    for (const t of spec.tasks) {
      order += 1;
      await prisma.task.create({
        data: {
          workspaceId,
          clientId: client.id,
          title: t.title,
          description: t.description ?? null,
          status: t.status,
          priority: t.priority ?? "MEDIUM",
          orderKey: order,
          assigneeId: t.mine ? ownerId : null,
          createdById: ownerId,
          dueDate: t.dueInDays === undefined ? null : at(t.dueInDays),
          blockedReason: t.blockedReason ?? null,
          blockedAt: t.blockedReason ? at(-2) : null,
          startedAt: t.status === "DOING" || t.status === "IN_REVIEW" || t.status === "DONE" ? at(-6) : null,
          completedAt: t.status === "DONE" ? at(-1) : null,
        },
      });
    }
  }

  for (const lead of DEMO_LEADS) {
    const client = await createClient(workspaceId, { ...lead, tasks: [] });
    await prisma.leadAction.create({
      data: {
        workspaceId,
        clientId: client.id,
        title: lead.followUp.title,
        dueAt: at(lead.followUp.dueInDays),
        ownerId,
        createdById: ownerId,
      },
    });
  }

  const clientIds = new Map(
    (await prisma.workspaceClient.findMany({ where: { workspaceId }, select: { id: true, slug: true } })).map((c) => [c.slug, c.id]),
  );
  for (const m of DEMO_MEETINGS) {
    const startedAt = at(m.daysAgo * -1);
    await prisma.meeting.create({
      data: {
        workspaceId,
        clientId: clientIds.get(m.clientSlug) ?? null,
        title: m.title,
        startedAt,
        endedAt: new Date(startedAt.getTime() + 45 * 60_000),
        attendees: m.attendees,
        status: "SUMMARISED",
        summary: m.summary,
        decisions: m.decisions,
        ownerUserId: ownerId,
        actionItems: { create: m.actions.map((text) => ({ text })) },
      },
    });
  }

  if (ownerId) {
    for (const c of DEMO_COMMITMENTS) {
      await prisma.commitment.create({
        data: {
          workspaceId,
          userId: ownerId,
          title: c.title,
          state: "suggested",
          source: c.source,
          quote: c.quote,
          counterpart: c.counterpart,
          evidenceLabel: c.evidenceLabel,
          dueAt: at(c.dueInDays),
        },
      });
    }
  }
}

function createClient(workspaceId: string, spec: DemoClientSpec) {
  return prisma.workspaceClient.create({
    data: {
      workspaceId,
      name: spec.name,
      slug: spec.slug,
      website: spec.website,
      status: spec.status ?? "ACTIVE",
      leadStage: spec.leadStage ?? null,
      leadValue: spec.leadValue ?? null,
      leadSource: spec.leadSource ?? null,
    },
    select: { id: true },
  });
}
