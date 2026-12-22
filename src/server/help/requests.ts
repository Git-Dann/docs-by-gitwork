/**
 * "Get help" (CLAUDE.md §420): a question from someone at a business to Foundry support, and the
 * conversation that follows.
 *
 *   - Anyone in a business (never Gitwork, never from a support view) can ask, from the profile
 *     menu. They see their own requests in Settings → Privacy & data → Support; its Admins and
 *     Super Admins see all of the business's.
 *   - Platform admins answer from /app/platform/support. A reply emails the person who asked,
 *     from Foundry's own sender (workspaceId null), and marks the request Waiting on them; their
 *     reply opens it again.
 *
 * Help requests are the business's own data (they are in its export and go with it).
 */

import type { Prisma, SupportRequestStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { escapeHtml, sendWorkspaceEmail } from "@/server/email";
import { isAtLeast } from "@/types/auth";
import { HOME_WORKSPACE_SLUG, PlatformInputError } from "@/lib/platform-rules";
import { HELP_BODY_MAX, HELP_SUBJECT_MAX } from "@/lib/business-rules";
import { PLATFORM_ADMIN_EMAILS } from "@/server/platform/admin-record";
import { appUrl } from "@/server/platform/workspaces";
import type { HelpRequestSummary, HelpRequestThread, HelpStatus } from "@/lib/business-types";

export const HELP_STATUSES = ["OPEN", "WAITING", "DONE"] as const satisfies readonly HelpStatus[];

interface Caller {
  id: string;
  role: string;
  workspaceId: string;
  supportGrantId?: string;
  previewedBy?: string;
}

class HelpError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "HelpError";
  }
}

function clean(value: unknown, max: number, what: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new PlatformInputError(`Add ${what}.`);
  if (text.length > max) throw new PlatformInputError(`Keep ${what} under ${max.toLocaleString("en-GB")} characters.`);
  return text;
}

/** A person at a business, in their own business, and not Gitwork. */
async function assertBusinessCaller(caller: Caller) {
  if (caller.supportGrantId || caller.previewedBy) throw new HelpError("Help requests are sent as yourself.", 403);
  const ws = await prisma.workspace.findUnique({ where: { id: caller.workspaceId }, select: { id: true, name: true, slug: true } });
  if (!ws) throw new HelpError("Business not found", 404);
  if (ws.slug === HOME_WORKSPACE_SLUG) throw new HelpError("Gitwork's own team asks in Slack.", 403);
  return ws;
}

const SUMMARY_SELECT = {
  id: true,
  subject: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  workspaceId: true,
  workspace: { select: { name: true } },
  user: { select: { name: true, email: true } },
  _count: { select: { replies: true } },
} as const satisfies Prisma.SupportRequestSelect;

type SummaryRow = {
  id: string;
  subject: string;
  status: SupportRequestStatus;
  createdAt: Date;
  updatedAt: Date;
  workspaceId: string;
  workspace: { name: string };
  user: { name: string | null; email: string };
  _count: { replies: number };
};

function toSummary(r: SummaryRow, forPlatform: boolean): HelpRequestSummary {
  return {
    id: r.id,
    subject: r.subject,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    requesterName: r.user.name ?? r.user.email,
    replies: r._count.replies,
    ...(forPlatform ? { requesterEmail: r.user.email, workspaceId: r.workspaceId, workspaceName: r.workspace.name } : {}),
  };
}

async function threadOf(id: string, forPlatform: boolean): Promise<HelpRequestThread | null> {
  const r = await prisma.supportRequest.findUnique({
    where: { id },
    select: {
      ...SUMMARY_SELECT,
      body: true,
      replies: {
        orderBy: { createdAt: "asc" },
        select: { id: true, body: true, fromPlatform: true, createdAt: true, author: { select: { name: true, email: true } } },
      },
    },
  });
  if (!r) return null;
  return {
    ...toSummary(r, forPlatform),
    body: r.body,
    thread: r.replies.map((x) => ({
      id: x.id,
      body: x.body,
      fromPlatform: x.fromPlatform,
      // The business sees "Foundry support", never which of us replied.
      authorName: x.fromPlatform && !forPlatform ? "Foundry support" : (x.author?.name ?? x.author?.email ?? "Someone"),
      createdAt: x.createdAt.toISOString(),
    })),
  };
}

/** Who at a business sees a request: the person who asked, and the business's Admins. */
function seesAll(caller: Caller): boolean {
  return isAtLeast(caller.role, "ADMIN");
}

// ─── The business's side ──────────────────────────────────────────────────────

export async function createHelpRequest(caller: Caller, input: { subject: unknown; body: unknown }): Promise<HelpRequestThread> {
  const ws = await assertBusinessCaller(caller);
  const subject = clean(input.subject, HELP_SUBJECT_MAX, "a subject");
  const body = clean(input.body, HELP_BODY_MAX, "what you need help with");
  const req = await prisma.supportRequest.create({
    data: { workspaceId: ws.id, userId: caller.id, subject, body },
    select: { id: true },
  });
  await recordAuditEntry({ workspaceId: ws.id, actorId: caller.id, action: "help.request.created", target: `help.${req.id}` });
  await notifyPlatform(ws.name, subject, body).catch(() => undefined);
  return (await threadOf(req.id, false))!;
}

/** Tell the platform admins a new request has come in. Best effort. */
async function notifyPlatform(business: string, subject: string, body: string) {
  const admins = await prisma.user.findMany({ where: { isPlatformAdmin: true }, select: { email: true } });
  const to = [...new Set([...PLATFORM_ADMIN_EMAILS, ...admins.map((a) => a.email.toLowerCase())])];
  const link = `${appUrl()}/app/platform/support`;
  await Promise.all(
    to.map((email) =>
      sendWorkspaceEmail({
        workspaceId: null,
        to: email,
        subject: `Help request from ${business}: ${subject}`,
        text: `${business} asked for help.\n\n${subject}\n\n${body}\n\nReply in Platform: ${link}`,
        html: `<p><strong>${escapeHtml(business)}</strong> asked for help.</p><p><strong>${escapeHtml(subject)}</strong></p><p style="white-space:pre-wrap">${escapeHtml(body)}</p><p><a href="${escapeHtml(link)}">Reply in Platform</a></p>`,
      }).catch(() => undefined),
    ),
  );
}

export async function listMyHelpRequests(caller: Caller): Promise<HelpRequestSummary[]> {
  const ws = await prisma.workspace.findUnique({ where: { id: caller.workspaceId }, select: { slug: true } });
  if (!ws || ws.slug === HOME_WORKSPACE_SLUG) return [];
  const rows = await prisma.supportRequest.findMany({
    where: { workspaceId: caller.workspaceId, ...(seesAll(caller) ? {} : { userId: caller.id }) },
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: SUMMARY_SELECT,
  });
  return rows.map((r) => toSummary(r, false));
}

async function requestForCaller(caller: Caller, id: string) {
  const r = await prisma.supportRequest.findFirst({
    where: { id, workspaceId: caller.workspaceId },
    select: { id: true, userId: true, status: true, workspaceId: true },
  });
  if (!r || (!seesAll(caller) && r.userId !== caller.id)) throw new HelpError("Request not found", 404);
  return r;
}

export async function getMyHelpThread(caller: Caller, id: string): Promise<HelpRequestThread> {
  await requestForCaller(caller, id);
  return (await threadOf(id, false))!;
}

/** The business replies: the request is open again, for us. */
export async function replyAsBusiness(caller: Caller, id: string, body: unknown): Promise<HelpRequestThread> {
  await assertBusinessCaller(caller);
  const r = await requestForCaller(caller, id);
  const text = clean(body, HELP_BODY_MAX, "a reply");
  await prisma.$transaction([
    prisma.supportRequestReply.create({ data: { requestId: r.id, authorId: caller.id, fromPlatform: false, body: text } }),
    prisma.supportRequest.update({ where: { id: r.id }, data: { status: "OPEN" } }),
  ]);
  await recordAuditEntry({ workspaceId: r.workspaceId, actorId: caller.id, action: "help.request.replied", target: `help.${r.id}` });
  return (await threadOf(r.id, false))!;
}

// ─── The platform's side (every caller has passed requirePlatformAdmin) ──────────

export async function listAllHelpRequests(q: { status: HelpStatus | null; workspaceId: string | null }): Promise<HelpRequestSummary[]> {
  const rows = await prisma.supportRequest.findMany({
    where: { ...(q.status ? { status: q.status } : {}), ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}) },
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: SUMMARY_SELECT,
  });
  return rows.map((r) => toSummary(r, true));
}

export async function getHelpThreadForPlatform(id: string): Promise<HelpRequestThread> {
  const t = await threadOf(id, true);
  if (!t) throw new HelpError("Request not found", 404);
  return t;
}

/** We reply: it is waiting on them now (unless we say otherwise), and they're emailed. */
export async function replyAsPlatform(
  actorId: string,
  id: string,
  body: unknown,
  status: HelpStatus = "WAITING",
): Promise<HelpRequestThread & { emailed: boolean }> {
  const r = await prisma.supportRequest.findUnique({
    where: { id },
    select: { id: true, subject: true, workspaceId: true, workspace: { select: { name: true } }, user: { select: { email: true, name: true } } },
  });
  if (!r) throw new HelpError("Request not found", 404);
  const text = clean(body, HELP_BODY_MAX, "a reply");
  await prisma.$transaction([
    prisma.supportRequestReply.create({ data: { requestId: r.id, authorId: actorId, fromPlatform: true, body: text } }),
    prisma.supportRequest.update({ where: { id: r.id }, data: { status } }),
  ]);
  await recordAuditEntry({ workspaceId: r.workspaceId, actorId, action: "help.request.replied", target: `help.${r.id}`, metadata: { fromPlatform: true } });

  const link = `${appUrl()}/app/settings/support`;
  const res = await sendWorkspaceEmail({
    workspaceId: null,
    to: r.user.email,
    subject: `Re: ${r.subject}`,
    text: `Foundry support replied to your request "${r.subject}":\n\n${text}\n\nSee the whole conversation and reply: ${link}`,
    html: `<p>Foundry support replied to your request <strong>${escapeHtml(r.subject)}</strong>:</p><p style="white-space:pre-wrap">${escapeHtml(text)}</p><p><a href="${escapeHtml(link)}">See the whole conversation and reply</a></p>`,
  }).catch(() => ({ ok: false }));
  return { ...(await threadOf(r.id, true))!, emailed: !!res.ok };
}

export async function setHelpStatus(actorId: string, id: string, status: HelpStatus): Promise<HelpRequestThread> {
  const r = await prisma.supportRequest.findUnique({ where: { id }, select: { id: true, status: true, workspaceId: true } });
  if (!r) throw new HelpError("Request not found", 404);
  if (r.status !== status) {
    await prisma.supportRequest.update({ where: { id }, data: { status } });
    await recordAuditEntry({
      workspaceId: r.workspaceId,
      actorId,
      action: "help.request.status_changed",
      target: `help.${r.id}`,
      before: { status: r.status },
      after: { status },
    });
  }
  return getHelpThreadForPlatform(id);
}
