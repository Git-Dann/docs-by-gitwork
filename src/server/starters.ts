import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createStarterVersion, starterToSnapshot } from "@/server/starter-versions";
import { trimChars } from "@/lib/linear-text";

// ── Starters (Prompt→Production library) ────────────────────────────────────────
// A Gitwork-branded catalog of reusable building blocks, surfaced as an admin-only tool inside
// Pulse. Mirrors the DocumentTemplate / OnboardingForm catalog shape. Every entry is presented
// under the Gitwork name only — internal provenance lives in content._buildRef and is stripped
// by serializeStarter so it never reaches any client payload.

export type StarterType = "PROMPT" | "SKILL" | "PLUGIN" | "KIT" | "COLLECTION";
export type StarterStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type StarterCuratorState = "ACTIVE" | "STALE" | "ARCHIVED";

/**
 * Flexible per-starter payload. `_buildRef` is INTERNAL provenance (what we're building on top
 * of) and is deliberately stripped before serialization — it must never surface in the UI.
 */
export interface StarterContent {
  whatYouGet?: string[];
  install?: string[];
  techStack?: string[];
  promptText?: string;
  /** Hidden search terms — functions, use-cases, synonyms. Powers smart search; never rendered
   * as visible chips (folded into StarterListItem.searchText server-side). */
  keywords?: string[];
  /** Public "view & use" reference — the upstream this starter is built from. */
  sourceLabel?: string;
  /** Public link to the source (direct repo, or a GitHub search when the exact repo isn't pinned). */
  sourceUrl?: string;
  /** Internal only — never serialized to any client surface. */
  _buildRef?: string;
  [key: string]: unknown;
}

// ── Serialization ───────────────────────────────────────────────────────────────

export interface StarterListItem {
  id: string;
  name: string;
  slug: string;
  summary: string;
  type: StarterType;
  status: StarterStatus;
  tags: string[];
  featured: boolean;
  isDefault: boolean;
  /** Real "used it" events only (download, MCP prompts/get, scan adopt) — not card/detail views. */
  usageCount: number;
  /** Last genuine "used it" event — the recency signal the curator ages starters against. */
  lastUsedAt: string | null;
  /** Pinned starters are exempt from all curator auto-transitions + archival. */
  pinned: boolean;
  /** Curator lifecycle state — ACTIVE | STALE | ARCHIVED. */
  curatorState: StarterCuratorState;
  createdAt: string;
  updatedAt: string;
  /** Lowercased blob of name + summary + description + tags + hidden keywords, for client-side
   * search. Not shown anywhere — it's the search index, not display copy. */
  searchText: string;
}

/** Closed-loop proof: aggregated before→after health-score deltas across every project that
 * re-scanned after adopting this starter. Null when there's no outcome data yet. */
export interface StarterOutcomeStats {
  count: number;
  avgDelta: number;
}

export interface StarterRecord extends StarterListItem {
  description: string | null;
  content: StarterContent | null;
  outcomeStats: StarterOutcomeStats | null;
}

type StarterRow = {
  id: string;
  name: string;
  slug: string;
  summary: string;
  description: string | null;
  type: StarterType;
  status: StarterStatus;
  tags: string[];
  content: unknown;
  featured: boolean;
  isDefault: boolean;
  usageCount: number;
  lastUsedAt: Date | null;
  pinned: boolean;
  curatorState: StarterCuratorState;
  createdAt: Date;
  updatedAt: Date;
};

function serializeListItem(s: StarterRow): StarterListItem {
  const content = s.content && typeof s.content === "object" ? (s.content as StarterContent) : null;
  const keywords = Array.isArray(content?.keywords) ? content!.keywords! : [];
  const searchText = [s.name, s.summary, s.description ?? "", ...s.tags, ...keywords]
    .join(" ")
    .toLowerCase();
  return {
    id: s.id,
    name: s.name,
    slug: s.slug,
    summary: s.summary,
    type: s.type,
    status: s.status,
    tags: s.tags,
    featured: s.featured,
    isDefault: s.isDefault,
    usageCount: s.usageCount,
    lastUsedAt: s.lastUsedAt ? s.lastUsedAt.toISOString() : null,
    pinned: s.pinned,
    curatorState: s.curatorState,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    searchText,
  };
}

/** Strip the internal `_buildRef` provenance so it never leaves the server. */
function publicContent(content: unknown): StarterContent | null {
  if (!content || typeof content !== "object") return null;
  const { _buildRef, ...rest } = content as StarterContent;
  void _buildRef;
  return rest as StarterContent;
}

function serializeStarter(s: StarterRow, outcomeStats: StarterOutcomeStats | null): StarterRecord {
  return {
    ...serializeListItem(s),
    description: s.description,
    content: publicContent(s.content),
    outcomeStats,
  };
}

/** Aggregate every recorded before→after outcome for this starter. One query, read-only. */
export async function getStarterOutcomeStats(starterId: string): Promise<StarterOutcomeStats | null> {
  const agg = await prisma.starterOutcome.aggregate({
    where: { starterId },
    _count: true,
    _avg: { delta: true },
  });
  if (agg._count === 0 || agg._avg.delta === null) return null;
  return { count: agg._count, avgDelta: Math.round(agg._avg.delta * 10) / 10 };
}

// ── Workspace helper ──────────────────────────────────────────────────────────


/** Built-ins have a null workspaceId; workspace-authored starters carry the workspace id. */
function scopeWhere(workspaceId: string): Prisma.StarterWhereInput {
  return { OR: [{ workspaceId }, { workspaceId: null }] };
}

// ── Slug helpers ────────────────────────────────────────────────────────────────

function slugify(value: string): string {
  return trimChars(value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-"), "-") || "starter";
}

async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  const root = slugify(base);
  let candidate = root;
  let n = 1;
  // slug is globally unique; bump a numeric suffix until free.
  for (;;) {
    const existing = await prisma.starter.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!existing || existing.id === excludeId) return candidate;
    n += 1;
    candidate = `${root}-${n}`;
  }
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

export async function listStarters(workspaceId: string, filters?: {
  type?: StarterType;
  includeArchived?: boolean;
}): Promise<StarterListItem[]> {
  const workspace = { id: workspaceId };
  const rows = await prisma.starter.findMany({
    where: {
      ...scopeWhere(workspace.id),
      ...(filters?.type && { type: filters.type }),
      ...(filters?.includeArchived ? {} : { isArchived: false }),
    },
    orderBy: [{ featured: "desc" }, { isDefault: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(serializeListItem);
}

export async function getStarter(workspaceId: string, id: string): Promise<StarterRecord | null> {
  const workspace = { id: workspaceId };
  const row = await prisma.starter.findFirst({ where: { id, ...scopeWhere(workspace.id) } });
  if (!row) return null;
  return serializeStarter(row, await getStarterOutcomeStats(row.id));
}

export async function getStarterBySlug(workspaceId: string, slug: string): Promise<StarterRecord | null> {
  const workspace = { id: workspaceId };
  const row = await prisma.starter.findFirst({ where: { slug, ...scopeWhere(workspace.id) } });
  if (!row) return null;
  return serializeStarter(row, await getStarterOutcomeStats(row.id));
}

export async function createStarter(workspaceId: string, data: {
  name: string;
  summary: string;
  description?: string | null;
  type: StarterType;
  status?: StarterStatus;
  tags?: string[];
  content?: StarterContent | null;
}): Promise<StarterRecord> {
  const workspace = { id: workspaceId };
  const slug = await uniqueSlug(data.name);
  const row = await prisma.starter.create({
    data: {
      workspaceId: workspace.id,
      name: data.name,
      slug,
      summary: data.summary,
      description: data.description ?? null,
      type: data.type,
      status: data.status ?? "PUBLISHED",
      tags: data.tags ?? [],
      content: (data.content ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
  return serializeStarter(row, null);
}

export async function updateStarter(workspaceId: string, 
  id: string,
  data: {
    name?: string;
    summary?: string;
    description?: string | null;
    type?: StarterType;
    status?: StarterStatus;
    tags?: string[];
    content?: StarterContent | null;
    featured?: boolean;
    isArchived?: boolean;
    pinned?: boolean;
    curatorState?: StarterCuratorState;
  },
  actorId?: string | null,
): Promise<StarterRecord | null> {
  const workspace = { id: workspaceId };
  const existing = await prisma.starter.findFirst({ where: { id, ...scopeWhere(workspace.id) } });
  if (!existing) return null;
  // Auto-snapshot the prior state before any content-changing save (toggles like featured/pinned
  // don't count), so every meaningful edit is reversible from the version history.
  const CONTENT_KEYS = ["name", "summary", "description", "type", "status", "tags", "content"] as const;
  const contentChanging = CONTENT_KEYS.some((k) => k in data);
  const applyUpdate = (db: Prisma.TransactionClient | typeof prisma) =>
    db.starter.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.summary !== undefined && { summary: data.summary }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.type !== undefined && { type: data.type }),
        ...(data.status !== undefined && { status: data.status }),
        ...(data.tags !== undefined && { tags: data.tags }),
        ...(data.content !== undefined && {
          content: (data.content ?? Prisma.JsonNull) as Prisma.InputJsonValue | typeof Prisma.JsonNull,
        }),
        ...(data.featured !== undefined && { featured: data.featured }),
        ...(data.isArchived !== undefined && { isArchived: data.isArchived }),
        ...(data.pinned !== undefined && { pinned: data.pinned }),
        ...(data.curatorState !== undefined && { curatorState: data.curatorState }),
      },
    });
  const row = contentChanging
    ? await prisma.$transaction(async (tx) => {
        await createStarterVersion(tx, id, starterToSnapshot(existing), null, actorId ?? null);
        return applyUpdate(tx);
      })
    : await applyUpdate(prisma);
  return serializeStarter(row, null);
}

export async function deleteStarter(workspaceId: string, id: string): Promise<boolean> {
  const workspace = { id: workspaceId };
  const existing = await prisma.starter.findFirst({ where: { id, ...scopeWhere(workspace.id) } });
  if (!existing) return false;
  await prisma.starter.delete({ where: { id } });
  return true;
}

/**
 * Fork a starter (typically a Gitwork built-in) into this workspace so it can be edited without
 * touching the shipped library entry. The copy keeps provenance, drops isDefault, and gets a
 * fresh unique slug.
 */
export async function duplicateStarter(workspaceId: string, id: string): Promise<StarterRecord | null> {
  const workspace = { id: workspaceId };
  const source = await prisma.starter.findFirst({ where: { id, ...scopeWhere(workspace.id) } });
  if (!source) return null;
  const slug = await uniqueSlug(`${source.name}-copy`);
  const row = await prisma.starter.create({
    data: {
      workspaceId: workspace.id,
      name: `${source.name} (copy)`,
      slug,
      summary: source.summary,
      description: source.description,
      type: source.type,
      status: source.status,
      tags: source.tags,
      content: (source.content ?? undefined) as Prisma.InputJsonValue | undefined,
      isDefault: false,
    },
  });
  return serializeStarter(row, null);
}

/**
 * Record that a scan adopted a starter. Validates the scan is in this workspace and the starter is
 * reachable (workspace-owned or global built-in), then mirrors the id onto PulseScan.linkedStarterId
 * so the scan-results "Starters" slot flips to "View starter". One side only — a reusable Starter is
 * not back-linked to a single scan.
 */
export async function adoptStarterForScan(workspaceId: string, 
  scanId: string,
  starterId: string,
): Promise<{ scanId: string; starterId: string } | null> {
  const workspace = { id: workspaceId };
  const [scan, starter] = await Promise.all([
    prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId: workspace.id }, select: { id: true } }),
    prisma.starter.findFirst({ where: { id: starterId, ...scopeWhere(workspace.id) }, select: { id: true } }),
  ]);
  if (!scan || !starter) return null;
  await prisma.pulseScan.update({ where: { id: scanId }, data: { linkedStarterId: starterId } });
  await recordStarterUsage(workspaceId, starterId);
  return { scanId, starterId };
}

/**
 * Record a genuine "used it" event — a starter actually pulled into a chat/build, not just
 * viewed on a card or detail page. Called from the download route, MCP `prompts/get`, and
 * scan adoption. Non-critical: never throws, so a usage-tracking hiccup can't break the action
 * it's attached to.
 */
export async function recordStarterUsage(workspaceId: string, id: string): Promise<void> {
  const workspace = { id: workspaceId };
  try {
    // Bump the counter + stamp recency, and revive a STALE starter — using it resets the clock
    // (the curator's single telemetry choke point; all three usage sites route through here).
    await prisma.starter.updateMany({
      where: { id, ...scopeWhere(workspace.id) },
      data: { usageCount: { increment: 1 }, lastUsedAt: new Date() },
    });
    await prisma.starter.updateMany({
      where: { id, ...scopeWhere(workspace.id), curatorState: "STALE" },
      data: { curatorState: "ACTIVE" },
    });
  } catch {
    /* usage counting is non-critical */
  }
}
