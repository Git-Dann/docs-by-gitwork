/**
 * Writes, proved (§369). The route sweep in routes.test.ts calls every write with the other
 * business's id in its path; this file takes the main write routes one at a time and proves three
 * things about each:
 *
 *   1. The attack is refused: business B, a Super Admin, sends a valid body aimed at A's rows (and
 *      A at B's) and gets a 4xx. Batch routes that drop ids they don't own may answer 2xx instead.
 *   2. A's rows are unchanged in the database, read back directly, not taken from the response.
 *   3. The body was a real one: A's owner sends the same body at A's own rows and it is accepted
 *      and (unless noted) changes them. Without this, a refusal could just be a validation error,
 *      which is what the suite's old `{}` bodies proved.
 *
 * Some cases name the other business's row in the BODY, not the path: creating a task on its
 * client, assigning its person, moving a meeting onto its client, filing a request under its
 * release. The path sweep can't reach those.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { DOCX, type Body } from "./bodies";
import { IDS, OTHER, seedBoth, type Side, type SideIds } from "./fixtures";
import { API_ROOT, callAs, type Method } from "./harness";

type Case = {
  name: string;
  method: Method;
  /** `/api/tasks/[id]`, with `[x]` filled from `params`. */
  route: string;
  params?: (caller: SideIds, target: SideIds) => Record<string, string>;
  body: (caller: SideIds, target: SideIds) => Body;
  /** What must not change when another business calls: read straight from the database. */
  probe: (target: SideIds, caller: SideIds) => Promise<unknown>;
  /** A batch route drops ids that aren't the caller's and answers 2xx: that is a refusal too. */
  mayIgnore?: true;
  /** The owner's own call is accepted but changes nothing a probe sees (moving onto its own client). */
  controlIsNoop?: true;
  /** The owner's call changes rows later cases rely on: reseed after it. */
  reseed?: true;
  /** Why the owner can't make this call in the fixture. Then `attackStatuses` pins the refusal. */
  noControl?: string;
  attackStatuses?: number[];
};

const json = (value: unknown): Body => ({ json: value });
const TITLE = "Written by the other business";

const CASES: Case[] = [
  // ── Tasks ─────────────────────────────────────────────────────────────────
  {
    name: "create a task on the other business's client",
    method: "POST",
    route: "/api/tasks",
    body: (_c, t) => json({ clientId: t.client, title: TITLE }),
    probe: (t) => prisma.task.findMany({ where: { clientId: t.client }, select: { id: true, title: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "bulk-create tasks on the other business's client",
    method: "POST",
    route: "/api/tasks/batch",
    // Its own title: the batch skips one it already made with the same title.
    body: (_c, t) => json({ clientId: t.client, tasks: [{ title: `${TITLE} (batch)` }] }),
    probe: (t) => prisma.task.findMany({ where: { clientId: t.client }, select: { id: true, title: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "edit the other business's task",
    method: "PATCH",
    route: "/api/tasks/[id]",
    params: (_c, t) => ({ id: t.task }),
    body: () => json({ title: TITLE, priority: "HIGH" }),
    probe: (t) => prisma.task.findUnique({ where: { id: t.task } }),
  },
  {
    name: "bulk-edit the other business's task",
    method: "PATCH",
    route: "/api/tasks/batch",
    body: (_c, t) => json({ ids: [t.task], patch: { priority: "LOW" } }),
    probe: (t) => prisma.task.findUnique({ where: { id: t.task } }),
    mayIgnore: true,
  },
  {
    name: "move the other business's task on the board",
    method: "POST",
    route: "/api/tasks/[id]/move",
    params: (_c, t) => ({ id: t.task }),
    body: () => json({ status: "DOING", orderKey: 5 }),
    probe: (t) => prisma.task.findUnique({ where: { id: t.task }, select: { status: true, orderKey: true } }),
  },
  {
    name: "assign the other business's person to my own task",
    method: "PATCH",
    route: "/api/tasks/[id]",
    params: (c) => ({ id: c.task }),
    body: (_c, t) => json({ assigneeIds: [t.user] }),
    probe: (t) =>
      prisma.task.findMany({ where: { OR: [{ assignees: { some: { id: t.user } } }, { assigneeId: t.user }] }, select: { id: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "comment on the other business's task",
    method: "POST",
    route: "/api/tasks/[id]/comments",
    params: (_c, t) => ({ id: t.task }),
    body: () => json({ body: TITLE }),
    probe: (t) => prisma.taskComment.findMany({ where: { taskId: t.task }, orderBy: { id: "asc" } }),
  },

  // ── Clients ───────────────────────────────────────────────────────────────
  {
    // Not the name: renaming the owner's client would re-slug it and lose the later cases.
    name: "edit the other business's client",
    method: "PATCH",
    route: "/api/clients/[slug]",
    params: (_c, t) => ({ slug: t.clientSlug }),
    body: () => json({ notes: TITLE, primaryContactName: TITLE }),
    probe: (t) => prisma.workspaceClient.findUnique({ where: { id: t.client }, select: { name: true, notes: true, primaryContactName: true, status: true } }),
  },
  {
    name: "put the other business's person on my client's product team",
    method: "PUT",
    route: "/api/clients/[slug]/product-team",
    params: (c) => ({ slug: c.clientSlug }),
    body: (_c, t) => json({ userIds: [t.user] }),
    probe: async (t) => (await prisma.workspaceClient.findMany({ where: { productTeamUserIds: { has: t.user } }, select: { id: true } })).map((r) => r.id),
    mayIgnore: true,
  },

  // ── Documents ─────────────────────────────────────────────────────────────
  {
    name: "rename the other business's document",
    method: "PATCH",
    route: "/api/documents/[id]",
    params: (_c, t) => ({ id: t.document }),
    body: () => json({ title: TITLE }),
    probe: (t) => prisma.document.findUnique({ where: { id: t.document }, select: { title: true, updatedAt: true } }),
  },
  {
    name: "overwrite the other business's Press .docx",
    method: "PUT",
    route: "/api/documents/[id]/file",
    params: (_c, t) => ({ id: t.pressDocument }),
    body: () => ({ bytes: DOCX, type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
    probe: async (t) => Buffer.from((await prisma.document.findUniqueOrThrow({ where: { id: t.pressDocument }, select: { pressDoc: true } })).pressDoc ?? []).toString("hex"),
  },
  {
    name: "comment on the other business's document",
    method: "POST",
    route: "/api/documents/[id]/comments",
    params: (_c, t) => ({ id: t.document }),
    body: () => json({ body: TITLE }),
    probe: (t) => prisma.documentComment.findMany({ where: { documentId: t.document }, orderBy: { id: "asc" } }),
  },

  // ── The client's wiki: Pages, sections, requests ─────────────────────────
  {
    name: "add a Page to the other business's wiki",
    method: "POST",
    route: "/api/clients/[slug]/wiki/text-pages",
    params: (_c, t) => ({ slug: t.clientSlug }),
    body: () => json({ title: TITLE, content: TITLE }),
    probe: (t) => prisma.wikiTextPage.findMany({ where: { wikiId: t.wiki }, orderBy: { id: "asc" } }),
  },
  {
    name: "edit a Page in the other business's wiki",
    method: "PATCH",
    route: "/api/clients/[slug]/wiki/text-pages/[pageId]",
    params: (_c, t) => ({ slug: t.clientSlug, pageId: t.textPage }),
    body: () => json({ title: TITLE, content: TITLE }),
    probe: (t) => prisma.wikiTextPage.findUnique({ where: { id: t.textPage } }),
  },
  {
    name: "edit a page section of the other business's wiki",
    method: "POST",
    route: "/api/clients/[slug]/wiki/pages",
    params: (_c, t) => ({ slug: t.clientSlug }),
    body: () => json({ type: "RUNBOOK", title: TITLE, content: { body: TITLE } }),
    probe: async (t) => [
      await prisma.clientWiki.findUnique({ where: { id: t.wiki } }),
      await prisma.clientWikiPage.findMany({ where: { wikiId: t.wiki }, orderBy: { id: "asc" } }),
    ],
  },
  {
    name: "file a request in the other business's wiki",
    method: "POST",
    route: "/api/clients/[slug]/wiki/intake-items",
    params: (_c, t) => ({ slug: t.clientSlug }),
    body: () => json({ title: TITLE, type: "BUG" }),
    probe: (t) => prisma.clientWikiIntakeItem.findMany({ where: { wikiId: t.wiki }, select: { id: true, title: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "edit the other business's request",
    method: "PATCH",
    route: "/api/clients/[slug]/wiki/intake-items/[id]",
    params: (_c, t) => ({ slug: t.clientSlug, id: t.intakeItem }),
    body: () => json({ title: TITLE, priority: "HIGH" }),
    probe: (t) => prisma.clientWikiIntakeItem.findUnique({ where: { id: t.intakeItem } }),
  },
  {
    name: "file my own request under the other business's release",
    method: "PATCH",
    route: "/api/clients/[slug]/wiki/intake-items/[id]",
    params: (c) => ({ slug: c.clientSlug, id: c.intakeItem }),
    body: (_c, t) => json({ releaseId: t.release }),
    probe: (t) => prisma.clientWikiIntakeItem.findMany({ where: { releaseId: t.release }, select: { id: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "reply on the other business's request",
    method: "POST",
    route: "/api/clients/[slug]/wiki/intake-items/[id]/comments",
    params: (_c, t) => ({ slug: t.clientSlug, id: t.intakeItem }),
    body: () => json({ body: TITLE }),
    probe: (t) => prisma.clientWikiIntakeComment.findMany({ where: { intakeItemId: t.intakeItem }, orderBy: { id: "asc" } }),
  },

  // ── Meetings ──────────────────────────────────────────────────────────────
  {
    name: "add a decision to the other business's meeting",
    method: "PATCH",
    route: "/api/clients/[slug]/meetings/[id]",
    params: (_c, t) => ({ slug: t.clientSlug, id: t.meeting }),
    body: () => json({ decisionText: TITLE }),
    probe: (t) => prisma.meeting.findUnique({ where: { id: t.meeting }, select: { decisions: true, clientId: true } }),
  },
  {
    name: "move my own meeting onto the other business's client",
    method: "PATCH",
    route: "/api/clients/[slug]/meetings/[id]",
    params: (c) => ({ slug: c.clientSlug, id: c.meeting }),
    body: (_c, t) => json({ clientId: t.client }),
    probe: (t) => prisma.meeting.findMany({ where: { clientId: t.client }, select: { id: true }, orderBy: { id: "asc" } }),
    controlIsNoop: true,
  },
  {
    name: "link my meeting's action item to the other business's task",
    method: "PATCH",
    route: "/api/clients/[slug]/meetings/[id]",
    params: (c) => ({ slug: c.clientSlug, id: c.meeting }),
    body: (c, t) => json({ actionItemId: c.actionItem, taskId: t.task }),
    probe: (t) => prisma.meetingActionItem.findMany({ where: { taskId: t.task }, select: { id: true }, orderBy: { id: "asc" } }),
  },

  // ── The fact sheet (§374) ─────────────────────────────────────────────────
  {
    name: "mark the other business's fact wrong, through its client",
    method: "PATCH",
    route: "/api/clients/[slug]/facts",
    params: (_c, t) => ({ slug: t.clientSlug }),
    body: (_c, t) => json({ id: t.clientFact, hidden: true }),
    probe: (t) => prisma.clientFact.findUnique({ where: { id: t.clientFact } }),
  },
  {
    name: "mark the other business's fact wrong, through my own client",
    method: "PATCH",
    route: "/api/clients/[slug]/facts",
    params: (c) => ({ slug: c.clientSlug }),
    body: (_c, t) => json({ id: t.clientFact, hidden: true }),
    probe: (t) => prisma.clientFact.findUnique({ where: { id: t.clientFact } }),
    reseed: true,
  },

  // ── My work, and what Needs you acts on ──────────────────────────────────
  {
    name: "edit the other business's My work item",
    method: "PATCH",
    route: "/api/my-work/items/[id]",
    params: (_c, t) => ({ id: t.myWorkItem }),
    body: () => json({ title: TITLE, status: "DONE" }),
    probe: (t) => prisma.myWorkItem.findUnique({ where: { id: t.myWorkItem } }),
  },
  {
    name: "add a My work item to the other business's list",
    method: "POST",
    route: "/api/my-work/items",
    body: (_c, t) => json({ title: TITLE, listId: t.myWorkList }),
    probe: (t) => prisma.myWorkItem.findMany({ where: { listId: t.myWorkList }, select: { id: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "rename the other business's My work list",
    method: "PATCH",
    route: "/api/my-work/lists/[id]",
    params: (_c, t) => ({ id: t.myWorkList }),
    body: () => json({ name: TITLE }),
    probe: (t) => prisma.myWorkList.findUnique({ where: { id: t.myWorkList } }),
  },
  {
    name: "edit the other business's Social post",
    method: "PATCH",
    route: "/api/social/posts/[id]",
    params: (_c, t) => ({ id: t.socialPost }),
    body: () => json({ text: TITLE }),
    probe: (t) => prisma.socialPost.findUnique({ where: { id: t.socialPost } }),
  },
  {
    name: "put a Social post in the other business's planner",
    method: "POST",
    route: "/api/social/posts",
    body: (_c, t) => json({ for: t.user, date: null, about: "", strength: "", text: TITLE, comment: "", check: "", carousel: false, slides: [{ kind: "say", brand: "house", tone: 0, head: TITLE, items: [] }] }),
    probe: (t) => prisma.socialPost.findMany({ where: { userId: t.user }, select: { id: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "accept the other business's commitment into My work",
    method: "POST",
    route: "/api/my-work/items/from-commitment",
    body: (_c, t) => json({ commitmentId: t.commitment }),
    probe: (t) => prisma.commitment.findUnique({ where: { id: t.commitment } }),
  },
  {
    name: "approve the other business's expense",
    method: "POST",
    route: "/api/backstage/expenses/[id]/review",
    params: (_c, t) => ({ id: t.expense }),
    body: () => json({ status: "APPROVED", note: TITLE }),
    probe: (t) => prisma.expense.findUnique({ where: { id: t.expense }, omit: { receiptImage: true, receiptThumb: true } }),
    // The fixture's only member submitted the expense, and nobody may approve their own. So the
    // attack must be refused as "not yours" (403 or 404), not on the body.
    noControl: "nobody may review their own expense, and each business has one member",
    attackStatuses: [403, 404],
  },
  {
    name: "decide the other business's Dispatch proposal",
    method: "POST",
    route: "/api/dispatch/actions/[id]",
    params: (_c, t) => ({ id: t.dispatchAction }),
    body: () => json({ decision: "cancel" }),
    probe: (t) => prisma.dispatchAction.findUnique({ where: { id: t.dispatchAction } }),
  },

  // ── Monitors and releases ────────────────────────────────────────────────
  {
    name: "switch off the other business's uptime monitor",
    method: "PATCH",
    route: "/api/clients/[slug]/wiki/monitors/[id]",
    params: (_c, t) => ({ slug: t.clientSlug, id: t.wikiMonitor }),
    body: () => json({ name: TITLE, enabled: false }),
    probe: (t) => prisma.wikiMonitor.findUnique({ where: { id: t.wikiMonitor } }),
  },
  {
    name: "switch off the other business's Pulse monitor",
    method: "PATCH",
    route: "/api/pulse/monitors/[monitorId]",
    params: (_c, t) => ({ monitorId: t.monitor }),
    body: () => json({ frequency: "OFF", isActive: false }),
    probe: (t) => prisma.pulseMonitor.findUnique({ where: { id: t.monitor } }),
  },
  {
    name: "change the other business's Pulse journey",
    method: "PATCH",
    route: "/api/pulse/journeys/[journeyId]",
    params: (_c, t) => ({ journeyId: t.journey }),
    body: () => json({ name: TITLE }),
    probe: (t) => prisma.pulseJourney.findUnique({ where: { id: t.journey } }),
  },
  {
    name: "run the other business's Pulse journey",
    method: "POST",
    route: "/api/pulse/journeys/[journeyId]/run",
    params: (_c, t) => ({ journeyId: t.journey }),
    body: () => json({}),
    probe: (t) => prisma.pulseJourneyRun.count({ where: { journeyId: t.journey } }),
  },
  {
    name: "rename the other business's release",
    method: "PATCH",
    route: "/api/releases/[id]",
    params: (_c, t) => ({ id: t.release }),
    body: () => json({ name: TITLE }),
    probe: (t) => prisma.clientRelease.findUnique({ where: { id: t.release } }),
  },
  {
    name: "add a release to the other business's client",
    method: "POST",
    route: "/api/releases",
    body: (_c, t) => json({ clientId: t.client, version: "9.9.9", name: TITLE }),
    probe: (t) => prisma.clientRelease.findMany({ where: { clientId: t.client }, select: { id: true }, orderBy: { id: "asc" } }),
  },
  {
    name: "move the other business's release on its Timeline",
    method: "PATCH",
    route: "/api/clients/[slug]/wiki/board/releases/[releaseId]",
    params: (_c, t) => ({ slug: t.clientSlug, releaseId: t.release }),
    body: () => json({ startDate: "2027-01-15", endDate: "2027-02-15" }),
    probe: (t) => prisma.clientRelease.findUnique({ where: { id: t.release } }),
  },

  // ── Dispatch's library ───────────────────────────────────────────────────
  {
    name: "retitle the other business's library file",
    method: "PATCH",
    route: "/api/dispatch/library/[id]",
    params: (_c, t) => ({ id: t.libraryFile }),
    body: () => json({ title: TITLE, priority: "pin" }),
    probe: (t) => prisma.libraryFile.findUnique({ where: { id: t.libraryFile }, omit: { file: true } }),
  },
  {
    name: "tie my library file to the other business's client",
    method: "PATCH",
    route: "/api/dispatch/library/[id]",
    params: (c) => ({ id: c.libraryFile }),
    body: (_c, t) => json({ clientId: t.client }),
    probe: (t) => prisma.libraryFile.findMany({ where: { clientId: t.client }, select: { id: true }, orderBy: { id: "asc" } }),
  },

  // ── Last: the owner's call deletes or archives rows the cases above use ──
  {
    name: "bulk-delete the other business's task",
    method: "DELETE",
    route: "/api/tasks/batch",
    body: (_c, t) => json({ ids: [t.task] }),
    probe: (t) => prisma.task.findUnique({ where: { id: t.task }, select: { id: true } }),
    mayIgnore: true,
    reseed: true,
  },
  {
    name: "archive the other business's client",
    method: "POST",
    route: "/api/clients/[slug]/status",
    params: (_c, t) => ({ slug: t.clientSlug }),
    body: () => json({ status: "ARCHIVED" }),
    probe: (t) => prisma.workspaceClient.findUnique({ where: { id: t.client }, select: { status: true } }),
    reseed: true,
  },
];

function send(c: Case, caller: Side, target: Side) {
  const params = c.params?.(IDS[caller], IDS[target]) ?? {};
  const path = c.route.replace(/\[(\w+)\]/g, (_m, k: string) => params[k] ?? `[${k}]`);
  const file = join(API_ROOT, ...c.route.replace(/^\/api\//, "").split("/"), "route.ts");
  return callAs(caller, c.method, file, path, params, c.body(IDS[caller], IDS[target]));
}

const state = async (c: Case, target: Side, caller: Side) =>
  JSON.stringify(await c.probe(IDS[target], IDS[caller]), (_k, v) => (typeof v === "bigint" ? v.toString() : v));

beforeAll(async () => {
  await seedBoth(prisma);
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("writes with a real body never reach the other business", () => {
  it("covers the main write routes", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(35);
  });

  for (const c of CASES) {
    it(c.name, async () => {
      for (const attacker of ["b", "a"] as const) {
        const victim = OTHER[attacker];
        const before = await state(c, victim, attacker);
        const res = await send(c, attacker, victim);
        const after = await state(c, victim, attacker);
        expect(after, `${attacker}→${victim}: the other business's rows changed`).toBe(before);
        const refused = res.status !== null && res.status >= 400 && res.status < 500;
        const ignored = c.mayIgnore && res.status !== null && res.status >= 200 && res.status < 300;
        expect(refused || ignored, `${attacker}→${victim}: expected a refusal, got ${res.status} ${res.error ?? res.body.slice(0, 200)}`).toBe(true);
        if (c.attackStatuses) expect(c.attackStatuses, `${attacker}→${victim}: ${res.status} ${res.body.slice(0, 200)}`).toContain(res.status);
      }
      if (c.noControl) return;

      // The control: A's owner sends the same body at A's own rows. It must be accepted, so the
      // refusals above were about whose rows these are, not about the body.
      const before = await state(c, "a", "a");
      const res = await send(c, "a", "a");
      const accepted = res.status !== null && res.status >= 200 && res.status < 300;
      expect(accepted, `owner's own call was not accepted: ${res.status} ${res.error ?? res.body.slice(0, 300)}`).toBe(true);
      const after = await state(c, "a", "a");
      if (!c.controlIsNoop) expect(after, "the owner's own call changed nothing, so the body proves nothing").not.toBe(before);
      if (c.reseed) await seedBoth(prisma);
    });
  }
});
