/**
 * MCP tools that finish the wiki sections the handler only half-covered: the Changelog (list,
 * edit, approve, delete), free-text Pages (write, delete), a client's Platforms and Designs (edit,
 * remove) and Course Requests (edit, delete).
 *
 * Every write calls the server function the app's route calls, so the side effects match: an
 * approval records who approved it and pings the client's Slack once, a renumbered changelog entry
 * follows onto the Plan, a deleted Page goes to the restorable bin.
 *
 * Who may do what mirrors the app, and each tool matches the sibling it already has:
 * - Changelog writes: Developer rank or above (`resolveInternalChangelog`, add_changelog_entry).
 * - Pages writes: Developer rank or above (`resolveInternalTextPagesWriter`).
 * - Platforms, Designs and Course Requests: 'Manage clients', like add_platform, add_design and
 *   create_course_request.
 * Every write also refuses an external role, and `resolveClient` limits all of them to the
 * clients the caller can see. A row is always looked up inside that client: another client's id
 * is "not found", never acted on.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import {
  ForbiddenError,
  assertCan,
  canManageClients,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { isAtLeast, isExternalRole } from "@/types/auth";
import {
  deleteChangelogEntry,
  deleteCourseRequest,
  updateChangelogEntry,
  updateChangelogEntryStatus,
  updateCourseRequest,
} from "@/server/wiki";
import { assertEntryInWiki } from "@/server/wiki-changelog-access";
import {
  createTextPage,
  deleteTextPage,
  listTextPages,
  updateTextPage,
  type TextPageWriter,
} from "@/server/wiki-text-pages";
import {
  deleteClientDesign,
  deleteClientPlatform,
  updateClientDesign,
  updateClientPlatform,
} from "@/server/clients";
import { requireRowOfClient } from "@/server/clients-scope";
import { clientDesignCreateSchema, clientPlatformCreateSchema } from "@/server/validators";
import type { ToolDef, ToolCallResult } from "@/server/mcp/tool-kit";

export interface WikiContentToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

// ── who may ─────────────────────────────────────────────────────────────────

function assertTeamWriter(user: EffectiveUser, action: string): void {
  if (isExternalRole(user.role)) throw new ForbiddenError(`Only the Gitwork team can ${action}.`);
}

/** Changelog and Pages: Developer rank or above, as the app's routes require. */
function assertDeveloperWriter(user: EffectiveUser, action: string): void {
  assertTeamWriter(user, action);
  if (!isAtLeast(user.role, "DEVELOPER")) throw new ForbiddenError(`You don't have permission to ${action}.`);
}

/** Platforms, Designs, Course Requests: 'Manage clients', like the tools that add them. */
function assertClientManager(user: EffectiveUser, action: string): void {
  assertTeamWriter(user, action);
  assertCan(user, canManageClients, action);
}

/** The name an approval or a Page edit is recorded under, as the app records it. */
function byName(user: EffectiveUser): string {
  return user.name?.trim() || user.email || "Gitwork";
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ── Changelog ───────────────────────────────────────────────────────────────

const PLATFORMS = ["IOS", "ANDROID", "FIRESTICK", "WEB", "ALL"] as const;
type ChangelogPlatform = (typeof PLATFORMS)[number];

const PLATFORM_LABEL: Record<ChangelogPlatform, string> = {
  IOS: "iOS",
  ANDROID: "Android",
  FIRESTICK: "Fire TV",
  WEB: "Web",
  ALL: "All platforms",
};

const ENTRY_SELECT = {
  id: true,
  platform: true,
  version: true,
  title: true,
  body: true,
  releasedAt: true,
  createdAt: true,
  status: true,
  approvedAt: true,
  approvedByName: true,
} as const satisfies Prisma.ClientChangelogEntrySelect;

type EntryRow = {
  id: string;
  platform: string;
  version: string;
  title: string;
  body: string | null;
  releasedAt: Date | null;
  createdAt: Date;
  status: string;
  approvedAt: Date | null;
  approvedByName: string | null;
};

const sameVersion = (a: string, b: string) =>
  a.trim().replace(/^v/i, "").toLowerCase() === b.trim().replace(/^v/i, "").toLowerCase();

async function wikiIdOf(clientId: string): Promise<string | null> {
  const wiki = await prisma.clientWiki.findUnique({ where: { clientId }, select: { id: true } });
  return wiki?.id ?? null;
}

async function changelogEntries(wikiId: string): Promise<EntryRow[]> {
  return prisma.clientChangelogEntry.findMany({
    where: { wikiId },
    select: ENTRY_SELECT,
    orderBy: [{ createdAt: "desc" }],
  }) as Promise<EntryRow[]>;
}

/**
 * The entries a call means, inside this client's wiki: one id, or a version (narrowed by
 * platform). `many` lets a version match all its platforms (approving a release); otherwise a
 * version on two platforms needs `platform`. Ambiguity is an error, never a guess.
 */
async function findEntries(
  clientId: string,
  clientName: string,
  ref: { entry?: string; version?: string; platform?: ChangelogPlatform },
  many = false,
): Promise<{ wikiId: string; entries: EntryRow[] }> {
  const wikiId = await wikiIdOf(clientId);
  if (!wikiId) throw new Error(`${clientName} has no Changelog yet.`);
  const rows = await changelogEntries(wikiId);
  if (ref.entry) {
    const hit = rows.find((r) => r.id === ref.entry!.trim());
    if (!hit) throw new Error(`No changelog entry ${ref.entry} on ${clientName}.`);
    return { wikiId, entries: [hit] };
  }
  if (!ref.version) throw new Error("Pass the entry's id, or its version (and platform).");
  const ofVersion = rows.filter((r) => sameVersion(r.version, ref.version!));
  const matched = ref.platform ? ofVersion.filter((r) => r.platform === ref.platform) : ofVersion;
  if (matched.length === 0) {
    const versions = [...new Set(rows.map((r) => r.version))].slice(0, 12);
    throw new Error(
      `No ${ref.version}${ref.platform ? ` on ${PLATFORM_LABEL[ref.platform]}` : ""} in ${clientName}'s Changelog.` +
        (ofVersion.length ? ` ${ref.version} is on ${ofVersion.map((r) => PLATFORM_LABEL[r.platform as ChangelogPlatform] ?? r.platform).join(", ")}.` : "") +
        (versions.length ? ` Its versions: ${versions.join(", ")}.` : " It has no entries yet."),
    );
  }
  if (matched.length > 1 && !many) {
    throw new Error(
      `${clientName} has ${matched.length} entries for ${ref.version} (${matched
        .map((r) => `${PLATFORM_LABEL[r.platform as ChangelogPlatform] ?? r.platform}: ${r.id}`)
        .join(", ")}). Pass \`platform\`, or the entry's id.`,
    );
  }
  return { wikiId, entries: matched };
}

function entryOut(e: EntryRow) {
  return {
    id: e.id,
    platform: e.platform,
    version: e.version,
    title: e.title,
    body: e.body,
    status: e.status,
    approvedAt: e.approvedAt ? e.approvedAt.toISOString() : null,
    approvedBy: e.approvedByName,
    releasedAt: e.releasedAt ? e.releasedAt.toISOString() : null,
    createdAt: e.createdAt.toISOString(),
  };
}

const dateString = z.string().datetime({ offset: true }).or(z.string().date());

const entryRefShape = {
  client: z.string().min(1),
  entry: z.string().min(1).optional(),
  version: z.string().trim().min(1).max(40).optional(),
  platform: z.enum(PLATFORMS).optional(),
};

const listChangelogSchema = z.object({
  client: z.string().min(1),
  platform: z.enum(PLATFORMS).optional(),
  status: z.enum(["PENDING", "APPROVED"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const updateChangelogSchema = z.object({
  ...entryRefShape,
  setVersion: z.string().trim().min(1).max(40).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().max(20_000).nullable().optional(),
  releasedAt: dateString.nullable().optional(),
  status: z.enum(["PENDING", "APPROVED"]).optional(),
});

const entryRefSchema = z.object(entryRefShape);

const ENTRY_REF_PROPS = {
  client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
  entry: { type: "string", description: "The entry's id (see list_changelog). Or pass version (and platform)." },
  version: { type: "string", description: "The entry's version, e.g. 2.4.0." },
  platform: { type: "string", enum: [...PLATFORMS], description: "Which platform's entry, when a version has more than one." },
};

// ── Pages ───────────────────────────────────────────────────────────────────

const pageTitle = z.string().trim().min(1).max(120);
const pageContent = z.string().max(200_000, "That page is too long to save in one go. Split it into two pages.");

const upsertPageSchema = z.object({
  client: z.string().min(1),
  page: z.string().min(1).optional(),
  title: pageTitle.optional(),
  content: pageContent.optional(),
  teamOnly: z.boolean().optional(),
  baseUpdatedAt: z.string().datetime().optional(),
});

const pageRefSchema = z.object({ client: z.string().min(1), page: z.string().min(1) });

function findPage<T extends { id: string; title: string }>(pages: T[], ref: string): T | undefined {
  const want = ref.trim();
  return pages.find((p) => p.id === want) ?? pages.find((p) => p.title.trim().toLowerCase() === want.toLowerCase());
}

// ── Platforms and Designs ───────────────────────────────────────────────────

/** A row of this client's, by id or exact name (case-insensitive). Two with one name is an error. */
async function findByIdOrName(
  kind: "platform" | "design",
  clientId: string,
  clientName: string,
  ref: string,
): Promise<{ id: string; name: string }> {
  const rows =
    kind === "platform"
      ? await prisma.clientPlatform.findMany({ where: { clientId }, select: { id: true, name: true } })
      : await prisma.clientDesign.findMany({ where: { clientId }, select: { id: true, name: true } });
  const want = ref.trim();
  const byId = rows.find((r) => r.id === want);
  if (byId) return byId;
  const named = rows.filter((r) => r.name.trim().toLowerCase() === want.toLowerCase());
  if (named.length === 1) return named[0];
  const label = kind === "platform" ? "platform" : "design";
  if (named.length > 1) {
    throw new Error(`${clientName} has ${named.length} ${label}s called "${ref}" (${named.map((r) => r.id).join(", ")}). Pass the id.`);
  }
  throw new Error(
    `No ${label} "${ref}" on ${clientName}.` +
      (rows.length ? ` Its ${label}s: ${rows.map((r) => r.name).join(", ")}.` : ` It has no ${label}s yet.`),
  );
}

const platformShape = clientPlatformCreateSchema.shape;

const updatePlatformSchema = z
  .object({
    client: z.string().min(1),
    platform: z.string().min(1),
    name: platformShape.name.optional(),
    platformType: platformShape.platformType,
    url: platformShape.url,
    stagingUrl: platformShape.stagingUrl,
    repoUrl: platformShape.repoUrl,
    notes: platformShape.notes,
    featuredInWiki: platformShape.featuredInWiki,
    renewsOn: platformShape.renewsOn,
    renewalNote: platformShape.renewalNote,
    links: platformShape.links,
  })
  .strict();

const platformRefSchema = z.object({ client: z.string().min(1), platform: z.string().min(1) });

const designShape = clientDesignCreateSchema.shape;

const updateDesignSchema = z
  .object({
    client: z.string().min(1),
    design: z.string().min(1),
    name: designShape.name.optional(),
    url: designShape.url,
    notes: designShape.notes,
  })
  .strict();

const designRefSchema = z.object({ client: z.string().min(1), design: z.string().min(1) });

// ── Course requests ─────────────────────────────────────────────────────────

const COURSE_STATUSES = ["NEW", "SENT", "ADDED", "REJECTED"] as const;

/** A course request of this client's, by id or exact course name. */
async function findCourseRequest(
  clientId: string,
  clientName: string,
  ref: string,
): Promise<{ id: string; courseName: string; status: string }> {
  const want = ref.trim();
  const select = { id: true, courseName: true, status: true } as const;
  const byId = await prisma.clientCourseRequest.findFirst({ where: { id: want, wiki: { clientId } }, select });
  if (byId) return byId;
  const named = await prisma.clientCourseRequest.findMany({
    where: { wiki: { clientId }, courseName: { equals: want, mode: "insensitive" } },
    select,
    take: 10,
  });
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    throw new Error(
      `${clientName} has ${named.length} requests for "${ref}" (${named.map((r) => `${r.status}: ${r.id}`).join(", ")}). Pass the id.`,
    );
  }
  throw new Error(`No course request "${ref}" on ${clientName}. Use list_course_requests to find it.`);
}

const updateCourseSchema = z
  .object({
    client: z.string().min(1),
    request: z.string().min(1),
    courseName: z.string().trim().min(1).optional(),
    country: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    status: z.enum(COURSE_STATUSES).optional(),
  })
  .strict();

const courseRefSchema = z.object({ client: z.string().min(1), request: z.string().min(1) });

// ── the tools ───────────────────────────────────────────────────────────────

export function buildWikiContentTools({ resolveClient, textResult }: WikiContentToolDeps): ToolDef[] {
  return [
    {
      name: "list_changelog",
      description:
        "List a client's Changelog, grouped by version (newest first): each version's entries per " +
        "platform with title, notes, status (PENDING = waiting for the client's approval), and who " +
        "approved it and when. Filter by platform or status. Resolve the client by slug, name, or cuid.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          platform: { type: "string", enum: [...PLATFORMS], description: "Only this platform's entries." },
          status: { type: "string", enum: ["PENDING", "APPROVED"], description: "Only entries in this state." },
          limit: { type: "integer", description: "Most versions to return (default 20, max 100)." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listChangelogSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const wikiId = await wikiIdOf(client.id);
        const rows = (wikiId ? await changelogEntries(wikiId) : []).filter(
          (r) => (!p.platform || r.platform === p.platform) && (!p.status || r.status === p.status),
        );
        const groups = new Map<string, { version: string; latest: number; entries: EntryRow[] }>();
        for (const r of rows) {
          const key = r.version.trim().replace(/^v/i, "").toLowerCase();
          const at = (r.releasedAt ?? r.createdAt).getTime();
          const g = groups.get(key) ?? { version: r.version, latest: at, entries: [] };
          g.latest = Math.max(g.latest, at);
          g.entries.push(r);
          groups.set(key, g);
        }
        const versions = [...groups.values()]
          .sort((a, b) => b.latest - a.latest)
          .slice(0, p.limit ?? 20)
          .map((g) => ({
            version: g.version,
            approved: g.entries.every((e) => e.status === "APPROVED"),
            entries: g.entries.map(entryOut),
          }));
        const pending = rows.filter((r) => r.status === "PENDING").length;
        return textResult(
          { versions, totalVersions: groups.size, totalEntries: rows.length },
          rows.length
            ? `${client.name} — ${plural(groups.size, "version")}, ${plural(rows.length, "entry", "entries")}` +
                `${pending ? `, ${pending} waiting for approval` : ", all approved"}.`
            : `${client.name} has no changelog entries${p.platform || p.status ? " matching that" : " yet"}.`,
        );
      },
    },
    {
      name: "update_changelog_entry",
      description:
        "Edit an entry in a client's Changelog: its version (setVersion), title, notes (body), release " +
        "date, or status. Address it by id, or by version and platform. status APPROVED records you as " +
        "the approver and tells the client's Slack, as the app does; PENDING asks the client again. " +
        "Developer rank or above, for a client you can see.",
      inputSchema: {
        type: "object",
        properties: {
          ...ENTRY_REF_PROPS,
          setVersion: { type: "string", description: "A new version number for the entry." },
          title: { type: "string" },
          body: { type: ["string", "null"], description: "Markdown release notes, or null to clear them." },
          releasedAt: { type: ["string", "null"], description: "ISO date it went live, or null to clear it." },
          status: { type: "string", enum: ["PENDING", "APPROVED"] },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertDeveloperWriter(user, "edit this changelog");
        const p = updateChangelogSchema.parse(args);
        const edits = p.setVersion !== undefined || p.title !== undefined || p.body !== undefined || p.releasedAt !== undefined;
        if (!edits && p.status === undefined) throw new Error("Nothing to change. Pass at least one field to update.");
        // A status-only change uses the lightweight updater, as the app's route does.
        const statusOnly = !edits;
        const client = await resolveClient(user, p.client);
        const { wikiId, entries } = await findEntries(client.id, client.name, p);
        const target = entries[0];
        await assertEntryInWiki(target.id, wikiId);
        const entry = statusOnly
          ? await updateChangelogEntryStatus(target.id, p.status!, byName(user))
          : await updateChangelogEntry(
              target.id,
              { version: p.setVersion, title: p.title, body: p.body, releasedAt: p.releasedAt, status: p.status },
              byName(user),
            );
        return textResult(
          entry,
          `${client.name} — updated ${entry.version} (${PLATFORM_LABEL[entry.platform as ChangelogPlatform] ?? entry.platform}) ` +
            `"${entry.title}"${entry.status === "PENDING" ? ", waiting for the client's approval" : ", approved"}.`,
        );
      },
    },
    {
      name: "approve_changelog_entry",
      description:
        "Approve a release in a client's Changelog on the client's behalf, as a teammate can in the app. " +
        "You're recorded as the approver and the client's Slack hears about it once. Pass the entry's id, " +
        "or a version: with platform it approves that one entry, without it every platform of that " +
        "version still waiting. Developer rank or above, for a client you can see.",
      inputSchema: {
        type: "object",
        properties: { ...ENTRY_REF_PROPS },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertDeveloperWriter(user, "approve this changelog");
        const p = entryRefSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const { wikiId, entries } = await findEntries(client.id, client.name, p, true);
        const already = entries.filter((e) => e.status === "APPROVED");
        const approved = [];
        for (const e of entries.filter((x) => x.status !== "APPROVED")) {
          await assertEntryInWiki(e.id, wikiId);
          approved.push(await updateChangelogEntryStatus(e.id, "APPROVED", byName(user)));
        }
        const label = (e: { version: string; platform: string }) =>
          `${e.version} (${PLATFORM_LABEL[e.platform as ChangelogPlatform] ?? e.platform})`;
        return textResult(
          { approved, alreadyApproved: already.map(entryOut) },
          approved.length
            ? `${client.name} — approved ${approved.map(label).join(", ")} as ${byName(user)}.` +
                (already.length ? ` Already approved: ${already.map(label).join(", ")}.` : "")
            : `${client.name} — ${already.map(label).join(", ")} ${already.length === 1 ? "was" : "were"} already approved.`,
        );
      },
    },
    {
      name: "delete_changelog_entry",
      description:
        "Delete an entry from a client's Changelog. This can't be undone. Address it by id, or by " +
        "version and platform. Developer rank or above, for a client you can see.",
      inputSchema: {
        type: "object",
        properties: { ...ENTRY_REF_PROPS },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertDeveloperWriter(user, "delete from this changelog");
        const p = entryRefSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const { wikiId, entries } = await findEntries(client.id, client.name, p);
        const target = entries[0];
        await assertEntryInWiki(target.id, wikiId);
        await deleteChangelogEntry(target.id);
        return textResult(
          { deleted: true, id: target.id },
          `${client.name} — deleted ${target.version} (${PLATFORM_LABEL[target.platform as ChangelogPlatform] ?? target.platform}) "${target.title}" from the Changelog.`,
        );
      },
    },
    {
      name: "upsert_text_page",
      description:
        "Write one of a client wiki's free-text Pages (FAQs, descriptions, sources of truth) as " +
        "markdown. Pass `page` (an id or title from list_wiki) to change that page, title included; " +
        "without it, a page with this `title` is updated, or a new one is made. teamOnly keeps a page " +
        "off the client's wiki. Pass baseUpdatedAt (the page's updatedAt when you read it) to refuse " +
        "the save if someone changed it since. Developer rank or above, for a client you can see.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          page: { type: "string", description: "The page to change: its id, or its title (case-insensitive)." },
          title: { type: "string", description: "The page's title (up to 120 characters). Needed for a new page." },
          content: { type: "string", description: "The whole page as markdown. Replaces what's there." },
          teamOnly: { type: "boolean", description: "true keeps it off the client's wiki." },
          baseUpdatedAt: { type: "string", description: "The page's updatedAt when you read it (optional)." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertDeveloperWriter(user, "change Pages");
        const p = upsertPageSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const wiki = await prisma.clientWiki.upsert({
          where: { clientId: client.id },
          create: { clientId: client.id },
          update: {},
          select: { id: true, pagesEnabled: true },
        });
        const writer: TextPageWriter = { kind: "team", userId: user.id, name: byName(user) };
        const pages = await listTextPages(wiki.id, "team");
        const existing = p.page ? findPage(pages, p.page) : p.title ? findPage(pages, p.title) : undefined;
        if (p.page && !existing) {
          throw new Error(
            `${client.name} has no Page "${p.page}".` +
              (pages.length ? ` Its pages: ${pages.map((x) => x.title).join(", ")}.` : " It has no Pages yet.") +
              " Leave out `page` to make a new one.",
          );
        }
        const off = wiki.pagesEnabled ? "" : " Pages is switched off on this wiki; turn it on with enable_wiki_section (section pages).";
        if (existing) {
          if ((p.page ? p.title === undefined : true) && p.content === undefined && p.teamOnly === undefined) {
            throw new Error(
              p.page
                ? "Nothing to change. Pass title, content or teamOnly."
                : `${client.name} already has a Page called "${existing.title}". Pass content or teamOnly to change it.`,
            );
          }
          const page = await updateTextPage(wiki.id, existing.id, writer, {
            // Only a rename when it was asked for by `page`; matching by title never changes it.
            title: p.page ? p.title : undefined,
            content: p.content,
            teamOnly: p.teamOnly,
            baseUpdatedAt: p.baseUpdatedAt,
          });
          return textResult(
            { id: page.id, title: page.title, teamOnly: page.teamOnly, updatedAt: page.updatedAt, created: false },
            `${client.name} — saved the Page "${page.title}"${page.teamOnly ? " (team only)" : ""}.${off}`,
          );
        }
        if (!p.title) throw new Error("A new page needs a title.");
        const page = await createTextPage(wiki.id, writer, { title: p.title, content: p.content, teamOnly: p.teamOnly });
        return textResult(
          { id: page.id, title: page.title, teamOnly: page.teamOnly, updatedAt: page.updatedAt, created: true },
          `${client.name} — added the Page "${page.title}"${page.teamOnly ? " (team only)" : ""}.${off}`,
        );
      },
    },
    {
      name: "delete_text_page",
      description:
        "Delete one of a client wiki's free-text Pages, by id or title. It goes to the deleted list, " +
        "where the team can put it back from the wiki. Developer rank or above, for a client you can see.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          page: { type: "string", description: "The page's id, or its title (case-insensitive)." },
        },
        required: ["client", "page"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertDeveloperWriter(user, "change Pages");
        const p = pageRefSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const wikiId = await wikiIdOf(client.id);
        const pages = wikiId ? await listTextPages(wikiId, "team") : [];
        const page = findPage(pages, p.page);
        if (!wikiId || !page) {
          throw new Error(
            `${client.name} has no Page "${p.page}".` +
              (pages.length ? ` Its pages: ${pages.map((x) => x.title).join(", ")}.` : " It has no Pages yet."),
          );
        }
        await deleteTextPage(wikiId, page.id, { kind: "team", userId: user.id, name: byName(user) });
        return textResult(
          { deleted: true, id: page.id },
          `${client.name} — deleted the Page "${page.title}". It can be put back from the wiki.`,
        );
      },
    },
    {
      name: "update_platform",
      description:
        "Change one of a client's Platforms (see list_platforms): name, type, URLs, notes, featuredInWiki, " +
        "the renewal date and what renews, or its extra links (replaces them all). Address it by id or " +
        "exact name. Logins and passwords aren't accepted here: change those in Foundry, where they're " +
        "encrypted. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          platform: { type: "string", description: "The platform's id or exact name." },
          name: { type: "string" },
          platformType: { type: "string", description: "e.g. CMS, Hosting, Repo, Analytics. Empty clears it." },
          url: { type: "string", description: "Production URL. Empty clears it." },
          stagingUrl: { type: "string", description: "Staging URL. Empty clears it." },
          repoUrl: { type: "string", description: "Repository URL. Empty clears it." },
          notes: { type: "string", description: "Access notes, no secrets. Empty clears them." },
          featuredInWiki: { type: "boolean", description: "Show its production and staging links in the wiki header." },
          renewsOn: { type: "string", description: "YYYY-MM-DD the next thing on it renews or expires, or empty to clear." },
          renewalNote: { type: "string", description: "What renews then, e.g. 'Domain'." },
          links: {
            type: "array",
            description: "Extra links (ClickUp board, Figma file). Replaces the current list.",
            items: {
              type: "object",
              properties: { label: { type: "string" }, url: { type: "string" } },
              required: ["url"],
              additionalProperties: false,
            },
          },
        },
        required: ["client", "platform"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "change platforms");
        const { client: clientRef, platform: ref, ...fields } = updatePlatformSchema.parse(args);
        if (Object.values(fields).every((v) => v === undefined)) throw new Error("Nothing to change. Pass at least one field to update.");
        const client = await resolveClient(user, clientRef);
        const found = await findByIdOrName("platform", client.id, client.name, ref);
        await requireRowOfClient("platform", found.id, client.id);
        const updated = await updateClientPlatform(found.id, fields);
        if (!updated) throw new Error(`Platform "${ref}" not found on ${client.name}.`);
        return textResult(
          {
            id: updated.id,
            name: updated.name,
            platformType: updated.platformType,
            url: updated.url,
            stagingUrl: updated.stagingUrl,
            repoUrl: updated.repoUrl,
            notes: updated.notes,
            featuredInWiki: updated.featuredInWiki,
            renewsOn: updated.renewsOn,
            renewalNote: updated.renewalNote,
            links: updated.links,
            hasCredentials: updated.hasUsername || updated.hasPassword || updated.logins.length > 0,
          },
          `${client.name} — updated the platform "${updated.name}".`,
        );
      },
    },
    {
      name: "remove_platform",
      description:
        "Remove one of a client's Platforms, with the logins saved on it. This can't be undone. Address " +
        "it by id or exact name. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          platform: { type: "string", description: "The platform's id or exact name." },
        },
        required: ["client", "platform"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "remove platforms");
        const p = platformRefSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const found = await findByIdOrName("platform", client.id, client.name, p.platform);
        await requireRowOfClient("platform", found.id, client.id);
        await deleteClientPlatform(found.id);
        return textResult({ deleted: true, id: found.id }, `${client.name} — removed the platform "${found.name}".`);
      },
    },
    {
      name: "update_design",
      description:
        "Change one of a client's Designs (the card add_design adds to): its name, link or notes. Address " +
        "it by id or exact name. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          design: { type: "string", description: "The design's id or exact name." },
          name: { type: "string" },
          url: { type: "string", description: "Design URL (Figma etc.). Empty clears it." },
          notes: { type: "string", description: "Empty clears them." },
        },
        required: ["client", "design"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "change client designs");
        const { client: clientRef, design: ref, ...fields } = updateDesignSchema.parse(args);
        if (Object.values(fields).every((v) => v === undefined)) throw new Error("Nothing to change. Pass name, url or notes.");
        const client = await resolveClient(user, clientRef);
        const found = await findByIdOrName("design", client.id, client.name, ref);
        await requireRowOfClient("design", found.id, client.id);
        const updated = await updateClientDesign(found.id, fields);
        if (!updated) throw new Error(`Design "${ref}" not found on ${client.name}.`);
        return textResult(
          { id: updated.id, name: updated.name, url: updated.url, notes: updated.notes },
          `${client.name} — updated the design "${updated.name}".`,
        );
      },
    },
    {
      name: "remove_design",
      description:
        "Remove one of a client's Designs. This can't be undone. Address it by id or exact name. " +
        "Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          design: { type: "string", description: "The design's id or exact name." },
        },
        required: ["client", "design"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "remove client designs");
        const p = designRefSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const found = await findByIdOrName("design", client.id, client.name, p.design);
        await requireRowOfClient("design", found.id, client.id);
        await deleteClientDesign(found.id);
        return textResult({ deleted: true, id: found.id }, `${client.name} — removed the design "${found.name}".`);
      },
    },
    {
      name: "update_course_request",
      description:
        "Change one of a client's course requests (see list_course_requests): its status (NEW, SENT to " +
        "the course provider, ADDED and live, REJECTED), course name, country or notes. SENT records " +
        "when it was sent, as the app does. Address it by id or exact course name. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          request: { type: "string", description: "The request's id, or its exact course name." },
          status: { type: "string", enum: [...COURSE_STATUSES] },
          courseName: { type: "string" },
          country: { type: ["string", "null"], description: "null clears it." },
          notes: { type: ["string", "null"], description: "null clears them." },
        },
        required: ["client", "request"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "change course requests");
        const { client: clientRef, request: ref, ...fields } = updateCourseSchema.parse(args);
        if (Object.values(fields).every((v) => v === undefined)) {
          throw new Error("Nothing to change. Pass status, courseName, country or notes.");
        }
        const client = await resolveClient(user, clientRef);
        const found = await findCourseRequest(client.id, client.name, ref);
        await requireRowOfClient("courseRequest", found.id, client.id);
        const updated = await updateCourseRequest(found.id, fields);
        return textResult(
          updated,
          `${client.name} — "${updated.courseName}" is ${updated.status}` +
            `${fields.status && fields.status !== found.status ? ` (was ${found.status})` : ""}.`,
        );
      },
    },
    {
      name: "delete_course_request",
      description:
        "Delete one of a client's course requests. This can't be undone: to decline one, use " +
        "update_course_request with status REJECTED instead. Address it by id or exact course name. " +
        "Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
          request: { type: "string", description: "The request's id, or its exact course name." },
        },
        required: ["client", "request"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "delete course requests");
        const p = courseRefSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const found = await findCourseRequest(client.id, client.name, p.request);
        await requireRowOfClient("courseRequest", found.id, client.id);
        await deleteCourseRequest(found.id);
        return textResult(
          { deleted: true, id: found.id },
          `${client.name} — deleted the course request "${found.courseName}".`,
        );
      },
    },
  ];
}
