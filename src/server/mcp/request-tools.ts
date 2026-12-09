/**
 * MCP tools for a client's wiki Requests (the intake items): list, read, raise, edit, delete,
 * reply, promote to the Board, and the client's own categories.
 *
 * Every write goes through the server function its REST route calls
 * (`src/app/api/clients/[slug]/wiki/intake-items/**`), so the webhook to the client's tracker,
 * the release kept in step with a promoted task and the email to whoever raised it all happen
 * exactly as they do when someone clicks in the app.
 *
 * Who may do what mirrors those routes:
 * - Everything starts with `resolveClient`, which only finds clients the caller can open — the
 *   same question `assertClientWriter` / `assertClientReader` ask.
 * - Writes are for the Gitwork team, never an external role.
 * - promote_request is Admin or above, like the promote route.
 * - A request is found by id or exact title INSIDE that client's wiki, so an id from another
 *   client is "not found", never acted on.
 *
 * A release is named the way people say it ("v2.0.5") or by id, and resolved against that
 * client's releases; no match, or more than one, is an error listing the releases there are.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { ForbiddenError, type EffectiveUser } from "@/server/auth/effective-user";
import { isAtLeast, isExternalRole } from "@/types/auth";
import {
  addWikiIntakeComment,
  addWikiIntakeItem,
  deleteWikiIntakeItem,
  promoteWikiIntakeItemToTask,
  serializeWikiIntakeComment,
  updateWikiIntakeItem,
} from "@/server/wiki";
import { resolveRequestedBy } from "@/server/wiki-intake-attribution";
import { emailRaiserOnTeamReply } from "@/server/wiki-intake-reply-notify";
import { REQUEST_MAX_TITLE } from "@/lib/wiki-request-title";
import { deriveRequestStage, STAGE_LABEL, type WikiTaskStatus } from "@/lib/wiki-request-stage";
import {
  displayCategory,
  resolveIntakeCategories,
  usesDefaultCategories,
  type IntakeCategory,
} from "@/lib/wiki-intake-categories";
import { findReleaseByVersion, releaseIsVersion, releaseLabel } from "@/lib/tasks/releases";
import type { ToolCallResult, ToolDef } from "./tool-kit";

export interface RequestToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

const TYPES = ["BUG", "FEEDBACK", "TASK", "DESIGN"] as const;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
const STATUSES = ["NEW", "TRIAGED", "PROMOTED", "CLOSED"] as const;
const LABELS = ["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"] as const;
const MAX_TEXT = 10_000;

function assertTeam(user: EffectiveUser): void {
  if (isExternalRole(user.role)) throw new ForbiddenError("Only the Gitwork team can change a client's requests.");
}

// ── requests ─────────────────────────────────────────────────────────────────

/**
 * A request on this client's wiki, by id or exact title (case-insensitive). The client is in the
 * where clause, so another client's request is not found. Two requests with the same title is an
 * error asking for the id, never a guess.
 */
async function findRequest(
  clientId: string,
  clientName: string,
  ref: string,
): Promise<{ id: string; title: string; taskId: string | null }> {
  const want = ref.trim();
  const rows = await prisma.clientWikiIntakeItem.findMany({
    where: { wiki: { clientId }, OR: [{ id: want }, { title: { equals: want, mode: "insensitive" } }] },
    select: { id: true, title: true, taskId: true },
    take: 6,
  });
  const byId = rows.find((r) => r.id === want);
  if (byId) return byId;
  if (rows.length === 1) return rows[0];
  if (rows.length > 1) {
    throw new Error(`${clientName} has ${rows.length} requests called "${ref}". Pass the request's id (list_requests).`);
  }
  throw new Error(`No request "${ref}" on ${clientName}. Find it with list_requests.`);
}

/** The request columns the tools read. Never the screenshot bytes or their storage key. */
const ITEM_SELECT = {
  id: true,
  type: true,
  title: true,
  description: true,
  priority: true,
  status: true,
  requestedBy: true,
  externalRef: true,
  externalUrl: true,
  attachmentUrls: true,
  label: true,
  categoryId: true,
  categoryLabel: true,
  source: true,
  taskId: true,
  releaseId: true,
  mime: true,
  filename: true,
  device: true,
  osVersion: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** The board column of each linked task, for the request's live stage. */
async function taskStatuses(workspaceId: string, taskIds: (string | null)[]): Promise<Map<string, WikiTaskStatus>> {
  const ids = [...new Set(taskIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const rows = await prisma.task.findMany({ where: { id: { in: ids }, workspaceId }, select: { id: true, status: true } });
  return new Map(rows.map((r) => [r.id, r.status as WikiTaskStatus]));
}

async function wikiSettings(clientId: string): Promise<{ enabled: boolean; categories: IntakeCategory[]; isDefault: boolean }> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: { intakeEnabled: true, intakeCategories: true },
  });
  return {
    enabled: wiki?.intakeEnabled ?? true,
    categories: resolveIntakeCategories(wiki?.intakeCategories ?? null),
    isDefault: usesDefaultCategories(wiki?.intakeCategories ?? null),
  };
}

/** One of the client's categories, by id or label (case-insensitive). */
function findCategoryRef(categories: IntakeCategory[], ref: string, clientName: string): IntakeCategory {
  const want = ref.trim().toLowerCase();
  const match =
    categories.find((c) => c.id.toLowerCase() === want) ?? categories.find((c) => c.label.toLowerCase() === want);
  if (match) return match;
  throw new Error(
    `No request category "${ref}" on ${clientName}. Its categories: ${categories.map((c) => c.label).join(", ")}.`,
  );
}

// ── releases ─────────────────────────────────────────────────────────────────

type ReleaseRow = {
  id: string;
  version: string;
  name: string | null;
  changelogVersion: string | null;
  client: { releasesUseChangelog: boolean } | null;
};

async function clientReleases(workspaceId: string, clientId: string): Promise<ReleaseRow[]> {
  return prisma.clientRelease.findMany({
    where: { workspaceId, clientId },
    select: {
      id: true,
      version: true,
      name: true,
      changelogVersion: true,
      client: { select: { releasesUseChangelog: true } },
    },
    orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
  });
}

/**
 * A release named by the caller: its id, the version it's shown as ("v2.0.5", or "2.0.5"), its
 * planning version, or its full label ("v2.0.5 · Q4 Refinement"). '' means no release. Nothing
 * matching, or more than one, is an error naming this client's releases.
 */
export function resolveRequestRelease(releases: ReleaseRow[], ref: string, clientName: string): string | null {
  const want = ref.trim();
  if (!want) return null;
  const byId = releases.find((r) => r.id === want);
  if (byId) return byId.id;
  // The version it's shown as (the changelog number on clients that use it) comes first.
  const shown = releases.filter((r) => releaseIsVersion(r, want));
  if (shown.length === 1) return shown[0].id;
  if (shown.length === 0) {
    const planned = findReleaseByVersion(releases, want);
    if (planned) return planned.id;
    const labelled = releases.filter((r) => releaseLabel(r).toLowerCase() === want.toLowerCase());
    if (labelled.length === 1) return labelled[0].id;
  }
  const known = releases.length ? releases.map((r) => `${releaseLabel(r)} (id ${r.id})`).join("; ") : "none yet";
  throw new Error(
    shown.length > 1
      ? `"${ref}" matches ${shown.length} of ${clientName}'s releases. Pass the release id. Its releases: ${known}.`
      : `No release "${ref}" on ${clientName}. Its releases: ${known}.`,
  );
}

// ── schemas ──────────────────────────────────────────────────────────────────

const clientRef = z.string().trim().min(1);
const requestRef = z.string().trim().min(1);

const listSchema = z.object({
  client: clientRef,
  status: z.enum([...STATUSES, "OPEN"]).optional(),
  type: z.enum(TYPES).optional(),
  release: z.string().trim().optional(),
  search: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const getSchema = z.object({ client: clientRef, request: requestRef });

const createSchema = z.object({
  client: clientRef,
  title: z.string().trim().min(1).max(REQUEST_MAX_TITLE),
  description: z.string().trim().max(MAX_TEXT).optional(),
  type: z.enum(TYPES).optional(),
  category: z.string().trim().min(1).max(64).optional(),
  priority: z.enum(PRIORITIES).optional(),
  label: z.enum(LABELS).optional(),
});

const updateSchema = z.object({
  client: clientRef,
  request: requestRef,
  title: z.string().trim().min(1).max(REQUEST_MAX_TITLE).optional(),
  description: z.string().trim().max(MAX_TEXT).optional(),
  type: z.enum(TYPES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(STATUSES).optional(),
  label: z.enum([...LABELS, ""]).optional(),
  release: z.string().trim().max(200).optional(),
  requestedBy: z.string().trim().max(120).optional(),
});

const commentSchema = z.object({ client: clientRef, request: requestRef, body: z.string().trim().min(1).max(MAX_TEXT) });

const promoteSchema = z.object({
  client: clientRef,
  request: requestRef,
  assigneeIds: z.array(z.string().trim().min(1)).max(20).optional(),
});

const clientOnlySchema = z.object({ client: clientRef });

const CLIENT_PROP = { type: "string", description: "Client slug, name, or cuid (see list_clients)." };
const REQUEST_PROP = { type: "string", description: "The request's id (from list_requests) or its exact title." };

export function buildRequestTools({ resolveClient, textResult }: RequestToolDeps): ToolDef[] {
  return [
    {
      name: "list_requests",
      description:
        "List a client's wiki Requests (bugs, feedback, tasks and design asks raised by the client or the team), " +
        "newest first: id, title, type and category, status and the stage the client sees, priority, label, " +
        "release, who raised it, when, how many replies, and the Board task it was promoted to. Filter by " +
        "`status` (OPEN = anything not closed), `type`, `release` (a version like 'v2.0.5', or 'none'), and " +
        "`search` (title and description). Default 50, up to 200.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          status: { type: "string", enum: [...STATUSES, "OPEN"], description: "Only this status. OPEN = not closed." },
          type: { type: "string", enum: [...TYPES] },
          release: { type: "string", description: "A version like 'v2.0.5' or a release id; 'none' for requests with no release." },
          search: { type: "string", description: "Words in the title or description." },
          limit: { type: "number", description: "How many (1–200, default 50)." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const parsed = listSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const releases = await clientReleases(user.workspaceId, c.id);
        let releaseFilter: { releaseId?: string | null } = {};
        if (parsed.release !== undefined && parsed.release !== "") {
          releaseFilter =
            parsed.release.toLowerCase() === "none"
              ? { releaseId: null }
              : { releaseId: resolveRequestRelease(releases, parsed.release, c.name) };
        }
        const limit = parsed.limit ?? 50;
        const rows = await prisma.clientWikiIntakeItem.findMany({
          where: {
            wiki: { clientId: c.id },
            ...(parsed.status === "OPEN"
              ? { status: { not: "CLOSED" as const } }
              : parsed.status
                ? { status: parsed.status }
                : {}),
            ...(parsed.type ? { type: parsed.type } : {}),
            ...releaseFilter,
            ...(parsed.search
              ? {
                  OR: [
                    { title: { contains: parsed.search, mode: "insensitive" as const } },
                    { description: { contains: parsed.search, mode: "insensitive" as const } },
                  ],
                }
              : {}),
          },
          select: {
            ...ITEM_SELECT,
            _count: { select: { comments: { where: { deletedAt: null } } } },
          },
          orderBy: { createdAt: "desc" },
          take: limit + 1,
        });
        const more = rows.length > limit;
        const page = rows.slice(0, limit);
        const [settings, statuses] = await Promise.all([
          wikiSettings(c.id),
          taskStatuses(user.workspaceId, page.map((r) => r.taskId)),
        ]);
        const releaseById = new Map(releases.map((r) => [r.id, releaseLabel(r)]));
        const requests = page.map((r) => {
          const stage = deriveRequestStage(r.status, r.taskId ? (statuses.get(r.taskId) ?? null) : null);
          return {
            id: r.id,
            title: r.title,
            type: r.type,
            category: displayCategory(settings.categories, r),
            status: r.status,
            stage: STAGE_LABEL[stage],
            priority: r.priority,
            label: r.label,
            release: r.releaseId ? (releaseById.get(r.releaseId) ?? null) : null,
            requestedBy: r.requestedBy,
            createdAt: r.createdAt.toISOString(),
            replies: r._count.comments,
            taskId: r.taskId,
          };
        });
        const filtered = Boolean(parsed.status || parsed.type || parsed.release || parsed.search);
        const summary =
          (requests.length
            ? `${c.name} has ${more ? `more than ${limit}` : requests.length} ${filtered ? "matching " : ""}request${requests.length === 1 && !more ? "" : "s"}${more ? `; showing the newest ${limit}` : ""}.`
            : `${c.name} has no ${filtered ? "matching " : ""}requests.`) +
          (settings.enabled ? "" : " The Requests section is switched off on their wiki, so the client can't see these.");
        return textResult(requests, summary);
      },
    },
    {
      name: "get_request",
      description:
        "Read one of a client's wiki Requests in full: its description, category, status and stage, release, who " +
        "raised it, device and OS if given, links from the client's own tracker, the Board task it became, and " +
        "every reply in order (team and client). By id or exact title.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT_PROP, request: REQUEST_PROP },
        required: ["client", "request"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const parsed = getSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const found = await findRequest(c.id, c.name, parsed.request);
        const row = await prisma.clientWikiIntakeItem.findFirst({
          where: { id: found.id, wiki: { clientId: c.id } },
          select: {
            ...ITEM_SELECT,
            comments: {
              select: {
                id: true,
                authorKind: true,
                authorName: true,
                body: true,
                mentions: true,
                createdAt: true,
                editedAt: true,
                deletedAt: true,
                mime: true,
                filename: true,
              },
              orderBy: { createdAt: "asc" },
            },
          },
        });
        if (!row) throw new Error(`No request "${parsed.request}" on ${c.name}. Find it with list_requests.`);
        const [settings, statuses, releases] = await Promise.all([
          wikiSettings(c.id),
          taskStatuses(user.workspaceId, [row.taskId]),
          row.releaseId ? clientReleases(user.workspaceId, c.id) : Promise.resolve([] as ReleaseRow[]),
        ]);
        const taskStatus = row.taskId ? (statuses.get(row.taskId) ?? null) : null;
        const release = row.releaseId ? releases.find((r) => r.id === row.releaseId) : undefined;
        const replies = row.comments.map((cm) => {
          const s = serializeWikiIntakeComment(cm);
          return {
            id: s.id,
            from: s.authorKind === "TEAM" ? "team" : "client",
            author: s.authorName,
            body: s.deleted ? "(reply deleted)" : s.body,
            mentions: s.mentions.map((m) => m.name),
            hasScreenshot: s.hasImage,
            createdAt: s.createdAt,
            editedAt: s.editedAt,
          };
        });
        const request = {
          id: row.id,
          title: row.title,
          description: row.description,
          type: row.type,
          category: displayCategory(settings.categories, row),
          status: row.status,
          stage: STAGE_LABEL[deriveRequestStage(row.status, taskStatus)],
          priority: row.priority,
          label: row.label,
          release: release ? releaseLabel(release) : null,
          releaseId: row.releaseId,
          requestedBy: row.requestedBy,
          source: row.source,
          externalRef: row.externalRef,
          externalUrl: row.externalUrl,
          attachmentUrls: Array.isArray(row.attachmentUrls) ? row.attachmentUrls : [],
          hasScreenshot: Boolean(row.mime),
          device: row.device,
          osVersion: row.osVersion,
          taskId: row.taskId,
          taskStatus,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          replies,
        };
        return textResult(
          request,
          `"${row.title}" on ${c.name}: ${request.category}, ${request.stage.toLowerCase()}, ${replies.length} repl${replies.length === 1 ? "y" : "ies"}.`,
        );
      },
    },
    {
      name: "create_request",
      description:
        "Raise a request on a client's wiki Requests, as the team does from the app. It's attributed to you and " +
        "starts as NEW. Pick the client's own `category` (id or label, from list_request_categories) and it sets " +
        "the type; otherwise `type` (default FEEDBACK). Set its release or who asked with update_request, and put " +
        "it on the Board with promote_request.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          title: { type: "string", description: `One line (up to ${REQUEST_MAX_TITLE} characters).` },
          description: { type: "string", description: "The detail (optional)." },
          category: { type: "string", description: "One of the client's categories, by id or label. Decides the type." },
          type: { type: "string", enum: [...TYPES], description: "Used when no category is given. Default FEEDBACK." },
          priority: { type: "string", enum: [...PRIORITIES], description: "Default MEDIUM." },
          label: { type: "string", enum: [...LABELS], description: "The dev label it carries onto the Board." },
        },
        required: ["client", "title"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const parsed = createSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const categoryId = parsed.category
          ? findCategoryRef((await wikiSettings(c.id)).categories, parsed.category, c.name).id
          : null;
        const item = await addWikiIntakeItem(c.id, {
          type: parsed.type ?? "FEEDBACK",
          title: parsed.title,
          description: parsed.description ?? null,
          priority: parsed.priority ?? "MEDIUM",
          label: parsed.label ?? null,
          categoryId,
          // The route's rule: a signed-in Gitwork user is who raised it.
          requestedBy: resolveRequestedBy({ staffName: user.name ?? user.email }),
        });
        return textResult(
          item,
          `Raised "${item.title}" on ${c.name}'s Requests (id: ${item.id}${item.categoryLabel ? `, ${item.categoryLabel}` : ""}). ` +
            "It's NEW; promote_request puts it on the Board.",
        );
      },
    },
    {
      name: "update_request",
      description:
        "Change a request on a client's wiki: title, description, type, priority, status (NEW, TRIAGED, PROMOTED, " +
        "CLOSED), label, release, or who asked for it. Only what you pass changes; '' clears description, label, " +
        "release and requestedBy. A release is a version like 'v2.0.5' or a release id; if the request is on the " +
        "Board, its task moves to that release too. The client's own tracker is told, as in the app.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          request: REQUEST_PROP,
          title: { type: "string" },
          description: { type: "string", description: "'' clears it." },
          type: { type: "string", enum: [...TYPES] },
          priority: { type: "string", enum: [...PRIORITIES] },
          status: { type: "string", enum: [...STATUSES], description: "CLOSED marks it dealt with; its task isn't touched." },
          label: { type: "string", enum: [...LABELS, ""], description: "'' clears it." },
          release: { type: "string", description: "A version like 'v2.0.5' or a release id (list_releases); '' takes it out." },
          requestedBy: { type: "string", description: "Who asked for it; '' clears it." },
        },
        required: ["client", "request"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const parsed = updateSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const found = await findRequest(c.id, c.name, parsed.request);
        const patch: Parameters<typeof updateWikiIntakeItem>[1] = {};
        if (parsed.title !== undefined) patch.title = parsed.title;
        if (parsed.description !== undefined) patch.description = parsed.description || null;
        if (parsed.type !== undefined) patch.type = parsed.type;
        if (parsed.priority !== undefined) patch.priority = parsed.priority;
        if (parsed.status !== undefined) patch.status = parsed.status;
        if (parsed.label !== undefined) patch.label = parsed.label || null;
        if (parsed.requestedBy !== undefined) patch.requestedBy = parsed.requestedBy || null;
        let releaseText: string | null = null;
        if (parsed.release !== undefined) {
          const releases = await clientReleases(user.workspaceId, c.id);
          patch.releaseId = resolveRequestRelease(releases, parsed.release, c.name);
          const chosen = releases.find((r) => r.id === patch.releaseId);
          releaseText = chosen ? `release ${releaseLabel(chosen)}` : "no release";
        }
        const changed = Object.keys(patch);
        if (changed.length === 0) throw new Error("Nothing to change. Pass at least one field.");
        const item = await updateWikiIntakeItem(found.id, patch);
        const words = changed.map((k) => (k === "releaseId" ? releaseText : k));
        return textResult(
          item,
          `Updated "${item.title}" on ${c.name}: ${words.join(", ")}.` +
            (patch.releaseId !== undefined && item.taskId ? " Its Board task moved with it." : ""),
        );
      },
    },
    {
      name: "delete_request",
      description:
        "Delete a request from a client's wiki for good, with its replies and screenshot. The Board task it was " +
        "promoted to stays. To keep the record, update_request with status CLOSED instead.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT_PROP, request: REQUEST_PROP },
        required: ["client", "request"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const parsed = getSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const found = await findRequest(c.id, c.name, parsed.request);
        await deleteWikiIntakeItem(found.id);
        return textResult(
          { deleted: true, id: found.id },
          `Deleted "${found.title}" from ${c.name}'s Requests.` + (found.taskId ? " Its Board task is still there." : ""),
        );
      },
    },
    {
      name: "comment_request",
      description:
        "Reply on a request as the team, in plain text. The client sees it on their wiki, and whoever raised the " +
        "request is emailed, as when you reply in the app.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          request: REQUEST_PROP,
          body: { type: "string", description: "The reply, plain text." },
        },
        required: ["client", "request", "body"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const parsed = commentSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const found = await findRequest(c.id, c.name, parsed.request);
        const author = user.name ?? user.email;
        const comment = await addWikiIntakeComment(
          { slug: c.slug, workspaceId: user.workspaceId },
          found.id,
          { userId: user.id, name: author, isAdmin: isAtLeast(user.role, "ADMIN") },
          parsed.body,
          [],
          null,
        );
        if (!comment) throw new Error(`No request "${parsed.request}" on ${c.name}. Find it with list_requests.`);
        // The route's other notifications are all about @mentions, which a plain-text reply has none
        // of; this is the one that fires on every team reply. It logs its own failures.
        const email = await emailRaiserOnTeamReply({
          wikiId: comment.wikiId,
          itemId: found.id,
          authorName: author,
          body: comment.body,
        }).catch(() => ({ sent: false }));
        const { wikiId: _omit, canEdit: _e, canDelete: _d, ...reply } = comment;
        void _omit;
        void _e;
        void _d;
        return textResult(
          reply,
          `Replied on "${found.title}" (${c.name}).` + (email.sent ? " The person who raised it has been emailed." : ""),
        );
      },
    },
    {
      name: "promote_request",
      description:
        "Put a request on the client's Board as a task in Backlog, as Promote does in the app: it carries the " +
        "title, description, priority, label, release and screenshot, and the request is marked PROMOTED. " +
        "Optionally assign it (user ids from list_members). A request already promoted returns its task. Admin or above.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          request: REQUEST_PROP,
          assigneeIds: { type: "array", items: { type: "string" }, description: "User ids from list_members (optional)." },
        },
        required: ["client", "request"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        if (!isAtLeast(user.role, "ADMIN")) throw new ForbiddenError("Only an Admin can promote a request to the Board.");
        const parsed = promoteSchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const found = await findRequest(c.id, c.name, parsed.request);
        const assigneeIds = [...new Set(parsed.assigneeIds ?? [])];
        if (assigneeIds.length > 0) {
          const members = await prisma.workspaceMember.findMany({
            where: { workspaceId: user.workspaceId, userId: { in: assigneeIds }, ...ACTIVE_MEMBER },
            select: { userId: true },
          });
          const known = new Set(members.map((m) => m.userId));
          const unknown = assigneeIds.filter((id) => !known.has(id));
          if (unknown.length) throw new Error(`Not a current member of this workspace: ${unknown.join(", ")}. Use ids from list_members.`);
        }
        const result = await promoteWikiIntakeItemToTask(found.id, user.id, { assigneeIds });
        return textResult(
          result,
          found.taskId
            ? `"${found.title}" was already on ${c.name}'s Board (task ${result.taskId}).`
            : `Promoted "${found.title}" to ${c.name}'s Board: task ${result.taskId}, in Backlog.`,
        );
      },
    },
    {
      name: "list_request_categories",
      description:
        "List a client's own Requests categories (what the client picks when raising one) and the type each " +
        "behaves as (BUG, FEEDBACK, TASK, DESIGN). Use the id or label with create_request's `category`.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT_PROP },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const parsed = clientOnlySchema.parse(args);
        const c = await resolveClient(user, parsed.client);
        const settings = await wikiSettings(c.id);
        return textResult(
          { categories: settings.categories, isDefault: settings.isDefault, sectionEnabled: settings.enabled },
          `${c.name}'s request categories${settings.isDefault ? " (the built-in four)" : ""}: ` +
            `${settings.categories.map((cat) => cat.label).join(", ")}.`,
        );
      },
    },
  ];
}
