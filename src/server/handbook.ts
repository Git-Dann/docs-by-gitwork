import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_HANDBOOK_CATEGORY, estimateReadMinutes } from "@/lib/handbook";
import { trimChars } from "@/lib/linear-text";
import { authorKeywords, deriveKeywords, expandQuery, searchRank } from "@/server/handbook-search";

// ── Handbook (internal knowledgebase) ─────────────────────────────────────────────
// A searchable library of standards, playbooks and process for one business. Everyone inside reads
// what's published; Admins and Super Admins write, and are the only ones who see drafts and
// archived articles (canReadHandbook / canManageHandbook in effective-user.ts). Articles are
// markdown, grouped by a free-text `category`.

export type HandbookStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

// ── Serialization ─────────────────────────────────────────────────────────────

export interface HandbookAuthor {
  id: string;
  name: string | null;
}

export interface HandbookListItem {
  id: string;
  title: string;
  slug: string;
  summary: string;
  category: string;
  tags: string[];
  status: HandbookStatus;
  featured: boolean;
  readMinutes: number | null;
  updatedAt: string;
  createdAt: string;
  author: HandbookAuthor | null;
}

export interface HandbookRecord extends HandbookListItem {
  content: string;
  keywords: string[];
  viewCount: number;
  publishedAt: string | null;
}

const AUTHOR_SELECT = { select: { id: true, name: true } } as const;

// The library never shows the body, so the list doesn't load it.
const LIST_SELECT = {
  id: true,
  title: true,
  slug: true,
  summary: true,
  category: true,
  tags: true,
  status: true,
  featured: true,
  readMinutes: true,
  updatedAt: true,
  createdAt: true,
  author: AUTHOR_SELECT,
} satisfies Prisma.HandbookArticleSelect;

type HandbookListRow = Prisma.HandbookArticleGetPayload<{ select: typeof LIST_SELECT }>;
type HandbookRow = Prisma.HandbookArticleGetPayload<{ include: { author: typeof AUTHOR_SELECT } }>;

function serializeListItem(a: HandbookListRow): HandbookListItem {
  return {
    id: a.id,
    title: a.title,
    slug: a.slug,
    summary: a.summary,
    category: a.category,
    tags: a.tags,
    status: a.status,
    featured: a.featured,
    readMinutes: a.readMinutes,
    updatedAt: a.updatedAt.toISOString(),
    createdAt: a.createdAt.toISOString(),
    author: a.author ? { id: a.author.id, name: a.author.name } : null,
  };
}

function serializeArticle(a: HandbookRow): HandbookRecord {
  return {
    ...serializeListItem(a),
    content: a.content,
    // Only the author's own: the automatic ones are worked out again on every save.
    keywords: authorKeywords(a),
    viewCount: a.viewCount,
    publishedAt: a.publishedAt ? a.publishedAt.toISOString() : null,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function slugify(value: string): string {
  return trimChars(value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-"), "-") || "article";
}

async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base);
  let candidate = root;
  let n = 1;
  for (;;) {
    const existing = await prisma.handbookArticle.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    // "new" is the New article page's address.
    if (!existing && candidate !== "new") return candidate;
    n += 1;
    candidate = `${root}-${n}`;
  }
}

function normalizeCategory(category?: string | null): string {
  const trimmed = (category ?? "").trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_HANDBOOK_CATEGORY;
}

// ── CRUD ────────────────────────────────────────────────────────────────────────

export async function listHandbookArticles(workspaceId: string, filters?: {
  q?: string;
  category?: string;
  includeArchived?: boolean;
  /** For readers: no drafts, nothing archived. */
  publishedOnly?: boolean;
}): Promise<HandbookListItem[]> {
  const q = filters?.q?.trim();
  // Smart search: the phrase itself across the text, plus related terms (concept map) against the
  // labels and hidden keywords, so "ship" finds the deploy article. Short related terms ("ci",
  // "ui") only match a whole keyword: inside a title they're in "principles" and "building".
  const terms = q ? expandQuery(q) : [];
  const words = terms.filter((t) => t.length > 3);
  const searchOr: Prisma.HandbookArticleWhereInput[] | undefined = q
    ? [
        { title: { contains: q, mode: "insensitive" } },
        { summary: { contains: q, mode: "insensitive" } },
        { content: { contains: q, mode: "insensitive" } },
        { category: { contains: q, mode: "insensitive" } },
        ...words.map((t) => ({ title: { contains: t, mode: "insensitive" as const } })),
        ...words.map((t) => ({ summary: { contains: t, mode: "insensitive" as const } })),
        { keywords: { hasSome: terms } },
        { tags: { hasSome: terms } },
      ]
    : undefined;

  const rows = await prisma.handbookArticle.findMany({
    where: {
      workspaceId,
      ...(filters?.category ? { category: filters.category } : {}),
      ...(filters?.publishedOnly
        ? { status: "PUBLISHED" }
        : filters?.includeArchived
          ? {}
          : { status: { not: "ARCHIVED" } }),
      ...(searchOr ? { OR: searchOr } : {}),
    },
    orderBy: [{ featured: "desc" }, { orderKey: "asc" }, { updatedAt: "desc" }],
    select: LIST_SELECT,
  });
  // Best answer first; the sort is stable, so the library's own order settles ties.
  if (q) rows.sort((a, b) => searchRank(q, b) - searchRank(q, a));
  return rows.map(serializeListItem);
}

/** One article, by id or by slug: articles link to each other by slug. */
export async function getHandbookArticle(
  workspaceId: string,
  idOrSlug: string,
  options?: { publishedOnly?: boolean },
): Promise<HandbookRecord | null> {
  const row = await prisma.handbookArticle.findFirst({
    where: {
      workspaceId,
      OR: [{ id: idOrSlug }, { slug: idOrSlug }],
      ...(options?.publishedOnly ? { status: "PUBLISHED" } : {}),
    },
    include: { author: AUTHOR_SELECT },
  });
  return row ? serializeArticle(row) : null;
}

export async function createHandbookArticle(workspaceId: string, data: {
  title: string;
  summary?: string | null;
  category?: string | null;
  content?: string | null;
  tags?: string[];
  keywords?: string[];
  status?: HandbookStatus;
  authorId?: string | null;
}): Promise<HandbookRecord> {
  const slug = await uniqueSlug(data.title);
  const content = data.content ?? "";
  const status = data.status ?? "PUBLISHED";
  const tags = data.tags ?? [];
  const category = normalizeCategory(data.category);
  const row = await prisma.handbookArticle.create({
    data: {
      workspaceId,
      authorId: data.authorId ?? null,
      title: data.title,
      slug,
      summary: (data.summary ?? "").trim(),
      category,
      content,
      tags,
      keywords: deriveKeywords({ title: data.title, category, tags, explicit: data.keywords }),
      status,
      readMinutes: estimateReadMinutes(content),
      publishedAt: status === "PUBLISHED" ? new Date() : null,
    },
    include: { author: AUTHOR_SELECT },
  });
  return serializeArticle(row);
}

export async function updateHandbookArticle(
  workspaceId: string,
  id: string,
  data: {
    title?: string;
    summary?: string | null;
    category?: string | null;
    content?: string | null;
    tags?: string[];
    keywords?: string[];
    status?: HandbookStatus;
    featured?: boolean;
    authorId?: string | null;
  },
): Promise<HandbookRecord | null> {
  const existing = await prisma.handbookArticle.findFirst({
    where: { id, workspaceId },
  });
  if (!existing) return null;

  // Whoever changes the text is its author. Pinning and publishing aren't writing, so they leave
  // the name alone, and pinning isn't an update, so it leaves the date alone too (§488).
  const textChanged =
    (data.title !== undefined && data.title !== existing.title) ||
    (data.summary !== undefined && (data.summary ?? "").trim() !== existing.summary) ||
    (data.category !== undefined && normalizeCategory(data.category) !== existing.category) ||
    (data.content !== undefined && (data.content ?? "") !== existing.content) ||
    (data.tags !== undefined && data.tags.join("\n") !== existing.tags.join("\n"));
  const statusChanged = data.status !== undefined && data.status !== existing.status;

  // Stamp publishedAt the first time an article goes live.
  const goingLive = data.status === "PUBLISHED" && existing.status !== "PUBLISHED";

  // Recompute hidden search keywords whenever any input to them changes, from the merged values.
  const keywordsChanged =
    data.title !== undefined || data.category !== undefined || data.tags !== undefined || data.keywords !== undefined;
  const nextKeywords = keywordsChanged
    ? deriveKeywords({
        title: data.title ?? existing.title,
        category: normalizeCategory(data.category ?? existing.category),
        tags: data.tags ?? existing.tags,
        explicit: data.keywords ?? authorKeywords(existing),
      })
    : undefined;

  const row = await prisma.handbookArticle.update({
    where: { id },
    data: {
      ...(data.title !== undefined && { title: data.title }),
      ...(data.summary !== undefined && { summary: (data.summary ?? "").trim() }),
      ...(data.category !== undefined && { category: normalizeCategory(data.category) }),
      ...(data.content !== undefined && {
        content: data.content ?? "",
        readMinutes: estimateReadMinutes(data.content ?? ""),
      }),
      ...(data.tags !== undefined && { tags: data.tags }),
      ...(nextKeywords !== undefined && { keywords: nextKeywords }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.featured !== undefined && { featured: data.featured }),
      ...(textChanged && data.authorId !== undefined && { authorId: data.authorId }),
      ...(!textChanged && !statusChanged && { updatedAt: existing.updatedAt }),
      ...(goingLive && existing.publishedAt === null ? { publishedAt: new Date() } : {}),
    },
    include: { author: AUTHOR_SELECT },
  });
  return serializeArticle(row);
}

export async function deleteHandbookArticle(workspaceId: string, id: string): Promise<boolean> {
  const existing = await prisma.handbookArticle.findFirst({
    where: { id, workspaceId },
    select: { id: true },
  });
  if (!existing) return false;
  await prisma.handbookArticle.delete({ where: { id } });
  return true;
}

/**
 * Best-effort read counter — never blocks or throws into the read path. Raw SQL because any Prisma
 * update also sets `updatedAt`, so opening an article used to mark it "Updated" today (§488).
 */
export async function recordHandbookView(workspaceId: string, id: string): Promise<void> {
  try {
    await prisma.$executeRaw`UPDATE "HandbookArticle" SET "viewCount" = "viewCount" + 1 WHERE "id" = ${id} AND "workspaceId" = ${workspaceId}`;
  } catch {
    /* view counting is non-critical */
  }
}

/** Distinct categories in use (for the library rail), each with its article count. */
export async function listHandbookCategories(
  workspaceId: string,
  options?: { publishedOnly?: boolean },
): Promise<{ category: string; count: number }[]> {
  const grouped = await prisma.handbookArticle.groupBy({
    by: ["category"],
    where: { workspaceId, status: options?.publishedOnly ? "PUBLISHED" : { not: "ARCHIVED" } },
    _count: { _all: true },
    orderBy: { category: "asc" },
  });
  return grouped.map((g) => ({
    category: g.category,
    count: g._count._all,
  }));
}
