/**
 * MCP tools for two client-wiki sections: **Resources** (section id `documents`: the links, files and
 * Foundry documents the client sees) and **Updates** (the weekly update to the client, CLAUDE.md §147).
 *
 * Every tool calls the server function its REST route calls (`src/server/wiki-documents.ts`,
 * `src/server/wiki-updates.ts`, `src/server/weekly-update.ts`), so a change made by Claude is the
 * change a person would have made, side effects included.
 *
 * Who may do what mirrors the routes, and is a little stricter where MCP has no UI to lean on:
 * - Every tool resolves the client through `resolveClient`, which is limited to the clients the
 *   caller can open (the routes' `assertClientReader` / `assertClientWriter`).
 * - Writes refuse external roles (guests and client users).
 * - Updates: publishing, editing and unpublishing also need 'Manage clients', as the routes do.
 * - Adding a Foundry document to Resources shares it publicly (the wiki card opens its
 *   `/docs/[token]` page). The from-doc route doesn't ask, but the Docs share route does, so a
 *   document that isn't shared yet needs 'Share documents' here. The document must also be one the
 *   caller can see in Docs (`documentScopeWhere` + their document types) and one the app would
 *   accept for this client (`listLinkableDocuments`).
 * - Every id is checked against the client before anything is written: another client's resource
 *   or update is "not found", never a 403 that confirms it exists.
 *
 * Nothing here returns file bytes or a share token: a Foundry document's link carries its share
 * token, so Resources lists it by document id instead.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  ForbiddenError,
  NotFoundError,
  allowedDocTypesForUser,
  assertCan,
  canManageClients,
  canShareDocs,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { isExternalRole } from "@/types/auth";
import {
  addDocumentToWiki,
  createLinkDocument,
  deleteDocument,
  listLinkableDocuments,
  loadWikiDocuments,
  updateDocument,
  type WikiDocumentDTO,
} from "@/server/wiki-documents";
import { loadUpdatesView, publishUpdate, unpublishUpdate } from "@/server/wiki-updates";
import { draftWeeklyUpdate } from "@/server/weekly-update";
import { documentScopeWhere } from "@/server/mcp/document-scope";
import { UPDATE_LIMITS, type PublishedUpdate } from "@/lib/wiki-updates";
import type { ToolCallResult, ToolDef } from "@/server/mcp/tool-kit";

export interface ResourceUpdateToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

const CLIENT_PROP = { type: "string", description: "Client slug, name, or cuid (see list_clients)." } as const;

function assertTeam(user: EffectiveUser, action: string): void {
  if (isExternalRole(user.role)) throw new ForbiddenError(`Only the Gitwork team can ${action}.`);
}

/** http(s) only: a `javascript:` or `data:` link on a client's wiki is never what anyone meant. */
const httpUrl = z
  .string()
  .trim()
  .url("Enter a valid URL")
  .refine((u) => /^https?:$/i.test(new URL(u).protocol), "Only http(s) links can be added.");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ── Resources ───────────────────────────────────────────────────────────────

/**
 * A Resources entry as Claude sees it. A Foundry document's `url` is its public share link, and the
 * token in it is the credential, so it is left out and the document id is given instead.
 */
function resourceView(d: WikiDocumentDTO, documentId: string | null) {
  return {
    id: d.id,
    title: d.title,
    kind: d.kind,
    url: d.kind === "LINK" ? d.url : null,
    host: d.kind === "LINK" ? d.host : null,
    documentId,
    fileName: d.fileName,
    fileSize: d.fileSize,
    addedAt: d.addedAt,
  };
}

/** Which Foundry document each Resources row mirrors, for this client only. */
async function documentIdsFor(clientId: string): Promise<Map<string, string>> {
  const rows = await prisma.wikiDocument.findMany({
    where: { wiki: { clientId }, documentId: { not: null } },
    select: { id: true, documentId: true },
  });
  return new Map(rows.filter((r) => r.documentId).map((r) => [r.id, r.documentId as string]));
}

/** A Resources entry on THIS client's wiki, by id or exact title. Anything else is not found. */
async function findResource(clientId: string, clientName: string, ref: string): Promise<WikiDocumentDTO> {
  const { documents } = await loadWikiDocuments(clientId);
  const want = ref.trim();
  const byId = documents.find((d) => d.id === want);
  if (byId) return byId;
  const named = documents.filter((d) => d.title.trim().toLowerCase() === want.toLowerCase());
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    throw new Error(`${clientName} has ${named.length} resources called "${ref}". Pass the id from list_resources.`);
  }
  throw new NotFoundError(
    `No resource "${ref}" on ${clientName}.` +
      (documents.length ? ` Its resources: ${documents.map((d) => d.title).join(", ")}.` : " It has no resources yet."),
  );
}

type Linkable = Awaited<ReturnType<typeof listLinkableDocuments>>[number] & { isShared: boolean };

/**
 * The Foundry documents this caller may add to this client's Resources: the set the app accepts
 * (`listLinkableDocuments`: the client's own and unassigned ones, not already there), cut to the
 * documents the caller can see in Docs.
 */
async function linkableForCaller(user: EffectiveUser, clientId: string): Promise<Linkable[]> {
  const linkable = await listLinkableDocuments(clientId);
  if (!linkable.length) return [];
  const visible = await prisma.document.findMany({
    where: {
      id: { in: linkable.map((d) => d.id) },
      documentType: { in: allowedDocTypesForUser(user) },
      AND: [await documentScopeWhere(user)],
    },
    select: { id: true, isShared: true },
  });
  const shared = new Map(visible.map((d) => [d.id, d.isShared]));
  return linkable.filter((d) => shared.has(d.id)).map((d) => ({ ...d, isShared: shared.get(d.id) ?? false }));
}

const listResourcesSchema = z.object({
  client: z.string().min(1),
  includeLinkable: z.boolean().optional(),
});

const addResourceSchema = z
  .object({
    client: z.string().min(1),
    title: z.string().trim().min(1).max(300).optional(),
    url: httpUrl.optional(),
    document: z.string().trim().min(1).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (Boolean(v.url) === Boolean(v.document)) {
      ctx.addIssue({ code: "custom", message: "Pass either `url` (with a `title`) or `document`, not both." });
    }
    if (v.url && !v.title) ctx.addIssue({ code: "custom", message: "A link needs a `title`." });
  });

const updateResourceSchema = z
  .object({
    client: z.string().min(1),
    resource: z.string().trim().min(1),
    title: z.string().trim().min(1).max(300).optional(),
    url: httpUrl.optional(),
  })
  .strict();

const resourceRefSchema = z.object({ client: z.string().min(1), resource: z.string().trim().min(1) }).strict();

// ── Updates ─────────────────────────────────────────────────────────────────

const listUpdatesSchema = z.object({ client: z.string().min(1), includeTimeline: z.boolean().optional() }).strict();
const getUpdateSchema = z.object({ client: z.string().min(1), update: z.string().trim().min(1) }).strict();
const draftUpdateSchema = z
  .object({ client: z.string().min(1), week: z.enum(["this", "last"]).optional(), regenerate: z.boolean().optional() })
  .strict();
const publishUpdateSchema = z
  .object({
    client: z.string().min(1),
    weekStart: z.string().max(10),
    subject: z.string().max(UPDATE_LIMITS.subject),
    body: z.string().max(UPDATE_LIMITS.body),
  })
  .strict();
const editUpdateSchema = z
  .object({
    client: z.string().min(1),
    update: z.string().trim().min(1),
    subject: z.string().max(UPDATE_LIMITS.subject).optional(),
    body: z.string().max(UPDATE_LIMITS.body).optional(),
  })
  .strict();
const deleteUpdateSchema = z.object({ client: z.string().min(1), update: z.string().trim().min(1) }).strict();

/** An update still on THIS client's wiki, by id. Another client's id, or an unpublished one, is not found. */
async function findLiveUpdate(clientId: string, id: string) {
  const row = await prisma.wikiWeeklyUpdate.findFirst({
    where: { id, archivedAt: null, wiki: { clientId } },
    select: { id: true, weekStart: true, subject: true, body: true },
  });
  if (!row) throw new NotFoundError("Update not found. Use list_updates for this client's updates.");
  return row;
}

/** Who published, as the route records it: the caller's name, else "Gitwork". */
async function publisher(user: EffectiveUser): Promise<{ userId: string; name: string }> {
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
  return { userId: user.id, name: me?.name?.trim() || "Gitwork" };
}

/** The Updates page for a client, or null when it has no wiki yet. */
async function updatesView(user: EffectiveUser, clientId: string) {
  const wiki = await prisma.clientWiki.findUnique({ where: { clientId }, select: { id: true } });
  if (!wiki) return null;
  return loadUpdatesView(user.workspaceId, clientId, wiki.id);
}

const preview = (body: string) => (body.length > 200 ? `${body.slice(0, 200)}…` : body);
const listItem = (u: PublishedUpdate) => ({ ...u, body: preview(u.body) });

export function buildResourceUpdateTools({ resolveClient, textResult }: ResourceUpdateToolDeps): ToolDef[] {
  return [
    {
      name: "list_resources",
      description:
        "List a client wiki's Resources: the links, uploaded files and Foundry documents the client sees. " +
        "Each has an id, title and kind (LINK, FILE or FOUNDRY). Files show their name and size, never their " +
        "contents; a Foundry document shows its documentId, not its share link. Pass includeLinkable to also " +
        "list the Foundry documents you could add with add_resource.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          includeLinkable: { type: "boolean", description: "Also list Foundry documents that can be added." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const parsed = listResourcesSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const [section, docIds] = await Promise.all([loadWikiDocuments(client.id), documentIdsFor(client.id)]);
        const resources = section.documents.map((d) => resourceView(d, docIds.get(d.id) ?? null));
        const linkable = parsed.includeLinkable
          ? (await linkableForCaller(user, client.id)).map((d) => ({
              id: d.id,
              title: d.title,
              documentType: d.documentType,
              unassigned: d.unassigned,
              shared: d.isShared,
            }))
          : undefined;
        return textResult(
          { client: client.name, enabled: section.enabled, resources, ...(linkable ? { linkable } : {}) },
          `${client.name} — ${plural(resources.length, "resource")}${section.enabled ? "" : " (Resources is switched off)"}.` +
            (linkable ? ` ${plural(linkable.length, "Foundry document")} can be added.` : ""),
        );
      },
    },
    {
      name: "add_resource",
      description:
        "Add a resource to a client wiki's Resources and switch the section on. Either a link (`title` + " +
        "an http(s) `url`), or a Foundry document (`document`: its id or exact title; see list_resources " +
        "with includeLinkable). Adding a document shares it publicly, because the client opens its share " +
        "page, and assigns it to this client if it had no client; a document not yet shared needs the " +
        "'Share documents' permission. Uploading files isn't supported here. Gitwork team only.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          title: { type: "string", description: "The card's title (a link needs one; a document uses its own)." },
          url: { type: "string", description: "An http(s) link, e.g. a Google Doc." },
          document: { type: "string", description: "A Foundry document's id or exact title." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "add to a client's Resources");
        const parsed = addResourceSchema.parse(args);
        const client = await resolveClient(user, parsed.client);

        if (parsed.url) {
          const doc = await createLinkDocument(client.id, { title: parsed.title!, url: parsed.url });
          return textResult(resourceView(doc, null), `${client.name} — "${doc.title}" added to Resources.`);
        }

        const want = parsed.document!;
        const linkable = await linkableForCaller(user, client.id);
        let target = linkable.find((d) => d.id === want);
        if (!target) {
          const named = linkable.filter((d) => d.title.trim().toLowerCase() === want.toLowerCase());
          if (named.length > 1) {
            throw new Error(
              `${named.length} documents are called "${want}" (${named.map((d) => d.id).join(", ")}). Pass the id.`,
            );
          }
          target = named[0];
        }
        if (!target) {
          throw new NotFoundError(
            `No document "${want}" that can be added to ${client.name}'s Resources. It must be one you can see in ` +
              "Docs, belong to this client or to no client, and not be there already.",
          );
        }
        if (!target.isShared) assertCan(user, canShareDocs, "share documents publicly");
        const doc = await addDocumentToWiki(client.id, target.id);
        if (!doc) throw new NotFoundError("Document not found for this client.");
        return textResult(
          resourceView(doc, target.id),
          `${client.name} — "${doc.title}" added to Resources.` +
            (target.isShared ? "" : " It is now shared, so the client can open it.") +
            (target.unassigned ? ` It is now assigned to ${client.name}.` : ""),
        );
      },
    },
    {
      name: "update_resource",
      description:
        "Rename a client's resource, or change a link's URL (http(s) only). Address it by id or exact title " +
        "from list_resources. A file's link can't be changed. Gitwork team only.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          resource: { type: "string", description: "The resource's id, or its exact title." },
          title: { type: "string", description: "New title." },
          url: { type: "string", description: "New http(s) link (not for files)." },
        },
        required: ["client", "resource"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "edit a client's Resources");
        const parsed = updateResourceSchema.parse(args);
        if (parsed.title === undefined && parsed.url === undefined) throw new Error("Nothing to change: pass `title` or `url`.");
        const client = await resolveClient(user, parsed.client);
        const existing = await findResource(client.id, client.name, parsed.resource);
        if (parsed.url !== undefined && existing.kind === "FILE") {
          throw new Error(`"${existing.title}" is an uploaded file, so it has no link to change.`);
        }
        const updated = await updateDocument(client.id, existing.id, { title: parsed.title, url: parsed.url });
        if (!updated) throw new NotFoundError("Resource not found.");
        const docIds = await documentIdsFor(client.id);
        return textResult(resourceView(updated, docIds.get(updated.id) ?? null), `${client.name} — "${updated.title}" updated.`);
      },
    },
    {
      name: "delete_resource",
      description:
        "Remove a resource from a client wiki's Resources, by id or exact title from list_resources. An " +
        "uploaded file is deleted with it. Removing a Foundry document only takes it off the wiki: the " +
        "document and its share link stay. Gitwork team only.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          resource: { type: "string", description: "The resource's id, or its exact title." },
        },
        required: ["client", "resource"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "remove from a client's Resources");
        const parsed = resourceRefSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const existing = await findResource(client.id, client.name, parsed.resource);
        const ok = await deleteDocument(client.id, existing.id);
        if (!ok) throw new NotFoundError("Resource not found.");
        return textResult({ deleted: true, id: existing.id }, `${client.name} — "${existing.title}" removed from Resources.`);
      },
    },
    {
      name: "list_updates",
      description:
        "List the weekly updates published to a client's wiki (Updates), newest first: id, the week (its " +
        "Monday), subject, who published it and a preview. Pass includeTimeline for the client's copy of " +
        "the last 12 weeks (what shipped, requests, meetings) and what's in progress, up next and waiting " +
        "on them: what the client sees beside the updates.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          includeTimeline: { type: "boolean", description: "Also return the client's week-by-week timeline." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const parsed = listUpdatesSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const view = await updatesView(user, client.id);
        const published = view?.published ?? [];
        return textResult(
          {
            client: client.name,
            updates: published.map(listItem),
            ...(parsed.includeTimeline && view ? { weeks: view.weeks, state: view.state, from: view.from } : {}),
            ...(view?.failed.length ? { failed: view.failed } : {}),
          },
          `${client.name} — ${plural(published.length, "published update")}.` +
            (view?.failed.length ? ` Couldn't read: ${view.failed.join(", ")}.` : ""),
        );
      },
    },
    {
      name: "get_update",
      description:
        "Read one weekly update on a client's wiki in full, by its id or its week (the Monday, YYYY-MM-DD).",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          update: { type: "string", description: "The update's id, or its week's Monday as YYYY-MM-DD." },
        },
        required: ["client", "update"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const parsed = getUpdateSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const view = await updatesView(user, client.id);
        const update = view?.published.find((u) => u.id === parsed.update || u.weekStart === parsed.update);
        if (!update) throw new NotFoundError(`${client.name} has no published update "${parsed.update}". Use list_updates.`);
        return textResult(update, `${client.name} — "${update.subject}" (week of ${update.weekStart}).`);
      },
    },
    {
      name: "draft_update",
      description:
        "Draft this week's (or last week's) update email to a client from what happened on their board, " +
        "releases, requests and meetings. Returns a subject and body and who it would go to. Nothing is sent " +
        "or saved: publish it with publish_update (weekStart = week.start), and send the email from your own " +
        "mail. The wording is written by AI only if you have AI generation (admin+); otherwise you get the " +
        "plain version, with the reason. Cached per week; regenerate asks the AI again. Gitwork team only.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          week: { type: "string", enum: ["this", "last"], description: "Default this." },
          regenerate: { type: "boolean", description: "Ignore the cached AI draft and write a new one." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "draft a client update");
        const parsed = draftUpdateSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const result = await draftWeeklyUpdate(user, client.id, { week: parsed.week ?? "this", regenerate: parsed.regenerate });
        if (!result) throw new NotFoundError("Client not found.");
        return textResult(
          {
            week: result.week,
            subject: result.draft.subject,
            body: result.draft.body,
            to: result.to,
            source: result.source,
            reason: result.reason,
            cached: result.cached,
            ...(result.failed.length ? { failed: result.failed } : {}),
          },
          `${client.name} — draft for ${result.week.label} (${result.source === "ai" ? "AI-written" : "plain"}). Nothing has been sent or published.` +
            (result.reason ? ` ${result.reason}` : ""),
        );
      },
    },
    {
      name: "publish_update",
      description:
        "Publish a weekly update to a client's wiki (Updates): it shows to the client straight away, and the " +
        "Updates section is switched on. One per week: publishing a week that already has one replaces it. " +
        "weekStart is that week's Monday (YYYY-MM-DD) and can't be in the future. Nothing is emailed or " +
        "posted to Slack. Needs 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          weekStart: { type: "string", description: "The week's Monday, YYYY-MM-DD (draft_update's week.start)." },
          subject: { type: "string", description: `Subject line (${UPDATE_LIMITS.subject} characters at most).` },
          body: { type: "string", description: "The update as the client will read it, plain text." },
        },
        required: ["client", "weekStart", "subject", "body"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "publish updates to a client's wiki");
        assertCan(user, canManageClients, "publish updates to a client's wiki");
        const parsed = publishUpdateSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const published = await publishUpdate(
          client.id,
          { weekStart: parsed.weekStart, subject: parsed.subject, body: parsed.body },
          await publisher(user),
        );
        return textResult(published, `${client.name} — "${published.subject}" is on their wiki (week of ${published.weekStart}).`);
      },
    },
    {
      name: "update_update",
      description:
        "Edit the subject or body of an update already on a client's wiki, by id from list_updates. The " +
        "client sees the new words straight away, and it's recorded as republished by you now. Nothing is " +
        "emailed. Needs 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          update: { type: "string", description: "The update's id (see list_updates)." },
          subject: { type: "string", description: "New subject." },
          body: { type: "string", description: "New body." },
        },
        required: ["client", "update"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "edit a client's updates");
        assertCan(user, canManageClients, "publish updates to a client's wiki");
        const parsed = editUpdateSchema.parse(args);
        if (parsed.subject === undefined && parsed.body === undefined) throw new Error("Nothing to change: pass `subject` or `body`.");
        const client = await resolveClient(user, parsed.client);
        const existing = await findLiveUpdate(client.id, parsed.update);
        const published = await publishUpdate(
          client.id,
          {
            weekStart: existing.weekStart.toISOString().slice(0, 10),
            subject: parsed.subject ?? existing.subject,
            body: parsed.body ?? existing.body,
          },
          await publisher(user),
        );
        return textResult(published, `${client.name} — "${published.subject}" updated on their wiki.`);
      },
    },
    {
      name: "delete_update",
      description:
        "Take a weekly update off a client's wiki (Unpublish), by id from list_updates. It's archived, not " +
        "destroyed. Needs 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          update: { type: "string", description: "The update's id (see list_updates)." },
        },
        required: ["client", "update"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user, "unpublish a client's update");
        assertCan(user, canManageClients, "unpublish an update");
        const parsed = deleteUpdateSchema.parse(args);
        const client = await resolveClient(user, parsed.client);
        const existing = await findLiveUpdate(client.id, parsed.update);
        await unpublishUpdate(client.id, existing.id);
        return textResult({ unpublished: true, id: existing.id }, `${client.name} — "${existing.subject}" is off their wiki.`);
      },
    },
  ];
}
