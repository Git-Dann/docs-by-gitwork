// Studio Canvas templates, saved in Foundry (§292). They used to live in each person's browser
// (localStorage), so clearing the browser or changing computer lost them. Now a template is a row,
// filed under one client (or the workspace's own brand) and shared with everyone in the workspace
// who can use Studio.
//
// Rules:
//  - Every call needs the `studio` permission (`canUseStudio`), the same one the page needs.
//  - Everything is scoped to the caller's workspace. A template id from another workspace is a 404.
//  - A client's templates need access to that client (`assertClientAccess`), like any client data.
//  - `doc` is checked for shape and size; it can carry uploaded images as data URIs, so it is
//    capped, and the message says so rather than failing somewhere less obvious.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  canUseStudio,
  ForbiddenError,
  NotFoundError,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { assertClientAccess } from "@/server/client-assignments";

/** A template's canvas, JSON-encoded, may be at most this big (images ride inside as data URIs). */
export const MAX_TEMPLATE_DOC_BYTES = 8 * 1024 * 1024;
export const MAX_TEMPLATE_NAME = 120;

/** The Studio modes a design can be saved from (§296). Canvas designs are its templates. */
export const STUDIO_KINDS = ["canvas", "screenshots", "icons"] as const;
export type StudioKind = (typeof STUDIO_KINDS)[number];

export function parseKind(v: unknown): StudioKind {
  if (v === undefined || v === null || v === "") return "canvas";
  if (typeof v === "string" && (STUDIO_KINDS as readonly string[]).includes(v)) return v as StudioKind;
  throw Object.assign(new Error("Unknown kind of Studio design."), { status: 400 });
}

export interface StudioTemplateDTO {
  id: string;
  name: string;
  createdAt: string;
  createdByName: string | null;
  doc: unknown;
}

function assertStudio(user: EffectiveUser): void {
  if (!canUseStudio(user)) throw new ForbiddenError("Studio permission required");
}

/** A client slug → its id in this workspace; null slug = the workspace's own brand. */
async function resolveClientId(user: EffectiveUser, slug: string | null): Promise<string | null> {
  if (!slug) return null;
  const client = await prisma.workspaceClient.findFirst({
    where: { workspaceId: user.workspaceId, slug },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Client not found");
  await assertClientAccess(user, client.id);
  return client.id;
}

/**
 * The checks a saved design must pass. Pure, so it can be tested on its own. A canvas must look like
 * one; screenshots and icons are settings objects, merged over the mode's defaults when opened.
 */
export function validateTemplateDoc(doc: unknown, kind: StudioKind = "canvas"): string | null {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return kind === "canvas" ? "The template has no canvas." : "There is nothing to save.";
  const d = doc as Record<string, unknown>;
  if (kind === "canvas" && (typeof d.sizeId !== "string" || !Array.isArray(d.layers) || !d.background || typeof d.background !== "object")) {
    return "That isn't a Studio canvas.";
  }
  const bytes = Buffer.byteLength(JSON.stringify(doc), "utf8");
  if (bytes > MAX_TEMPLATE_DOC_BYTES) {
    const mb = (bytes / 1024 / 1024).toFixed(1);
    return `This design is ${mb}MB, over the 8MB limit. Use smaller images and try again.`;
  }
  return null;
}

export function cleanTemplateName(name: unknown): string {
  const s = typeof name === "string" ? name.trim() : "";
  return (s || "Untitled template").slice(0, MAX_TEMPLATE_NAME);
}

export async function listStudioTemplates(user: EffectiveUser, clientSlug: string | null, kind: StudioKind = "canvas"): Promise<StudioTemplateDTO[]> {
  assertStudio(user);
  const clientId = await resolveClientId(user, clientSlug);
  const rows = await prisma.studioTemplate.findMany({
    where: { workspaceId: user.workspaceId, clientId, kind },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const authorIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
  const authors = authorIds.length
    ? await prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true, email: true } })
    : [];
  const nameOf = new Map(authors.map((a) => [a.id, a.name?.trim() || a.email]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdById ? (nameOf.get(r.createdById) ?? null) : null,
    doc: r.doc,
  }));
}

export async function createStudioTemplate(
  user: EffectiveUser,
  input: { clientSlug: string | null; name: unknown; doc: unknown; createdAt?: unknown; kind?: StudioKind },
): Promise<StudioTemplateDTO> {
  assertStudio(user);
  const kind = input.kind ?? "canvas";
  const problem = validateTemplateDoc(input.doc, kind);
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  const clientId = await resolveClientId(user, input.clientSlug);
  // A template moved up from the browser keeps the date it was first saved.
  const createdAt =
    typeof input.createdAt === "number" && Number.isFinite(input.createdAt) && input.createdAt < Date.now() + 60_000
      ? new Date(input.createdAt)
      : undefined;
  const row = await prisma.studioTemplate.create({
    data: {
      workspaceId: user.workspaceId,
      clientId,
      kind,
      name: cleanTemplateName(input.name),
      doc: input.doc as Prisma.InputJsonValue,
      createdById: user.id,
      ...(createdAt ? { createdAt } : {}),
    },
  });
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    createdByName: user.name?.trim() || user.email,
    doc: row.doc,
  };
}

/** The row, if it is in the caller's workspace and they can see its client. Otherwise 404. */
async function ownTemplate(user: EffectiveUser, id: string) {
  const row = await prisma.studioTemplate.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { id: true, clientId: true },
  });
  if (!row) throw new NotFoundError("Template not found");
  if (row.clientId) await assertClientAccess(user, row.clientId);
  return row;
}

export async function renameStudioTemplate(user: EffectiveUser, id: string, name: unknown): Promise<{ id: string; name: string }> {
  assertStudio(user);
  await ownTemplate(user, id);
  const row = await prisma.studioTemplate.update({ where: { id }, data: { name: cleanTemplateName(name) } });
  return { id: row.id, name: row.name };
}

export async function deleteStudioTemplate(user: EffectiveUser, id: string): Promise<void> {
  assertStudio(user);
  await ownTemplate(user, id);
  await prisma.studioTemplate.delete({ where: { id } });
}

// ── One design, read and replaced (§407: the MCP's Studio tools) ─────────────────────────────────
// The page only ever lists, creates, renames and deletes; an assistant also opens one design and
// saves a changed one back, so these two exist for it. Same rules as the rest: Studio permission,
// the caller's workspace, and access to the design's client.

export interface StudioDesignDTO extends StudioTemplateDTO {
  kind: StudioKind;
  clientId: string | null;
  clientSlug: string | null;
  clientName: string | null;
  updatedAt: string;
}

async function toDesignDTO(row: {
  id: string;
  name: string;
  kind: string;
  doc: unknown;
  clientId: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}): Promise<StudioDesignDTO> {
  const [client, author] = await Promise.all([
    row.clientId ? prisma.workspaceClient.findUnique({ where: { id: row.clientId }, select: { slug: true, name: true } }) : null,
    row.createdById ? prisma.user.findUnique({ where: { id: row.createdById }, select: { name: true, email: true } }) : null,
  ]);
  return {
    id: row.id,
    name: row.name,
    kind: parseKind(row.kind),
    doc: row.doc,
    clientId: row.clientId,
    clientSlug: client?.slug ?? null,
    clientName: client?.name ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    createdByName: author ? author.name?.trim() || author.email : null,
  };
}

export async function getStudioTemplate(user: EffectiveUser, id: string): Promise<StudioDesignDTO> {
  assertStudio(user);
  await ownTemplate(user, id);
  const row = await prisma.studioTemplate.findUniqueOrThrow({ where: { id } });
  return toDesignDTO(row);
}

/** The design changed between being read and being saved (§430): someone else saved it first. */
export class StudioDesignConflictError extends Error {
  readonly status = 409;
  constructor() {
    super("This design was changed by someone else while it was being edited. Open it again and redo the change.");
  }
}

/**
 * Rename a design and/or replace what it holds. The new doc passes the same checks as a new save.
 *
 * §430: `ifUpdatedAt` (the `updatedAt` the caller read the design at) makes the write conditional,
 * so a read-modify-write (the MCP's Studio tools) can't silently overwrite a save made in between.
 * The row is written only if it is still at that version; otherwise StudioDesignConflictError.
 */
export async function updateStudioTemplate(
  user: EffectiveUser,
  id: string,
  input: { name?: unknown; doc?: unknown; ifUpdatedAt?: string },
): Promise<StudioDesignDTO> {
  assertStudio(user);
  await ownTemplate(user, id);
  const current = await prisma.studioTemplate.findUniqueOrThrow({ where: { id }, select: { kind: true } });
  const data: Prisma.StudioTemplateUpdateManyMutationInput = {};
  if (input.name !== undefined) data.name = cleanTemplateName(input.name);
  if (input.doc !== undefined) {
    const problem = validateTemplateDoc(input.doc, parseKind(current.kind));
    if (problem) throw Object.assign(new Error(problem), { status: 400 });
    data.doc = input.doc as Prisma.InputJsonValue;
  }
  if (input.ifUpdatedAt !== undefined) {
    const at = new Date(input.ifUpdatedAt);
    if (Number.isNaN(at.getTime())) throw new StudioDesignConflictError();
    // updateMany so the version check and the write are one statement; @updatedAt still moves.
    const { count } = await prisma.studioTemplate.updateMany({
      where: { id, workspaceId: user.workspaceId, updatedAt: at },
      data: { ...data, updatedAt: new Date() },
    });
    if (count === 0) throw new StudioDesignConflictError();
    return toDesignDTO(await prisma.studioTemplate.findUniqueOrThrow({ where: { id } }));
  }
  const row = await prisma.studioTemplate.update({ where: { id }, data });
  return toDesignDTO(row);
}

/** Every design of every kind for one client (or the house brand), newest first, without their docs. */
export async function listStudioDesigns(
  user: EffectiveUser,
  opts: { clientSlug: string | null; kind?: StudioKind; allClients?: boolean },
): Promise<Omit<StudioDesignDTO, "doc">[]> {
  assertStudio(user);
  const where: Prisma.StudioTemplateWhereInput = { workspaceId: user.workspaceId, ...(opts.kind ? { kind: opts.kind } : {}) };
  if (!opts.allClients) where.clientId = await resolveClientId(user, opts.clientSlug);
  const rows = await prisma.studioTemplate.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: { id: true, name: true, kind: true, clientId: true, createdById: true, createdAt: true, updatedAt: true },
  });
  // Across every client, only the ones this person can work on.
  const visible: typeof rows = [];
  for (const r of rows) {
    if (!r.clientId) visible.push(r);
    else
      try {
        await assertClientAccess(user, r.clientId);
        visible.push(r);
      } catch {
        /* someone else's client: left out */
      }
  }
  const out = await Promise.all(visible.map((r) => toDesignDTO({ ...r, doc: null })));
  return out.map((d) => {
    const { doc, ...rest } = d;
    void doc;
    return rest;
  });
}
