/**
 * What each kind of source looks like to the knowledge layer (§364): its client, title, date and
 * text, read in pages of `updatedAt` so the indexer can pick up where it stopped. A source that is
 * archived, deleted or has no client comes back with `text: null`, and its passages are removed.
 *
 * Only Foundry's own records are read here. My work is never read (§291), nor any private
 * Foundry OS recording, with or without a client (§430).
 */

import { strFromU8, unzipSync } from "fflate";
import { prisma } from "@/lib/prisma";
import { docxText } from "@/lib/press-signature";
import type { RowKnowledgeType } from "@/lib/knowledge";

export interface KnowledgeSource {
  sourceId: string;
  /** The client it belongs to; null means it isn't indexed (and any passages go). */
  clientId: string | null;
  title: string;
  /** The day it's about (a meeting) or was last changed. */
  sourceDate: Date;
  updatedAt: Date;
  /** Null when it shouldn't be indexed: archived, empty or client-less. */
  text: string | null;
  /** Split per part when a part carries prices, so only those parts are hidden (see `price`). */
  parts?: Array<{ text: string; price: boolean }>;
  meta?: Record<string, unknown>;
}

export const PAGE_SIZE = 100;

/** Section keys or titles that carry prices: the same rule get_document uses (tools.ts PRICE_SECTION). */
export const PRICE_PART = /cost|pric|invest|fee|budget|rate|payment|quote|margin/i;
/** Press text carries prices when it names an amount. */
const MONEY_TEXT = /[£$€]\s?\d/;
/** Press suite documents that are about money from end to end. */
const PRICED_SUITE = new Set(["quote", "invoice", "deposit-invoice", "credit-note", "receipt", "payment-reminder"]);

/** Readable text out of structured JSON (sections, structured wiki pages). */
export function jsonText(value: unknown, depth = 0): string[] {
  if (depth > 8 || value == null) return [];
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((v) => jsonText(v, depth + 1));
  const out: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (/^(id|key|url|href|src|image|imageUrl|logo|icon|color|colour|style|variant|layout|type)$/i.test(k)) continue;
    out.push(...jsonText(v, depth + 1));
  }
  return out;
}

/** Rows changed after `since`. The indexer passes its cursor less a millisecond, so rows at the
 * cursor's own instant are read again (their hash makes that free) and never skipped. */
const after = (since: Date | null) => (since ? { updatedAt: { gt: since } } : {});

type Loader = (workspaceId: string, since: Date | null, take: number, ids?: string[]) => Promise<KnowledgeSource[]>;

const meetings: Loader = async (workspaceId, since, take, ids) => {
  const rows = await prisma.meeting.findMany({
    where: { workspaceId, ...after(since), ...(ids ? { id: { in: ids } } : {}) },
    select: {
      id: true,
      source: true,
      clientId: true,
      title: true,
      startedAt: true,
      createdAt: true,
      updatedAt: true,
      summary: true,
      decisions: true,
      transcriptText: true,
      actionItems: { select: { text: true, done: true } },
    },
    orderBy: { updatedAt: "asc" },
    take,
  });
  return rows.map((m) => {
    // A Foundry OS recording is its owner's private record even once filed under a client
    // (§430): never indexed, and any passages it already has are removed (text: null).
    if (m.source === "FOUNDRY_OS") {
      return { sourceId: m.id, clientId: m.clientId, title: m.title, sourceDate: m.startedAt ?? m.createdAt, updatedAt: m.updatedAt, text: null };
    }
    const decisions = Array.isArray(m.decisions) ? m.decisions.filter((d): d is string => typeof d === "string") : [];
    const text = [
      m.summary ? `Summary: ${m.summary}` : "",
      decisions.length ? `Decisions:\n${decisions.map((d) => `- ${d}`).join("\n")}` : "",
      m.actionItems.length ? `Action items:\n${m.actionItems.map((a) => `- ${a.done ? "(done) " : ""}${a.text}`).join("\n")}` : "",
      m.transcriptText ? `Notes:\n${m.transcriptText}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      sourceId: m.id,
      clientId: m.clientId,
      title: m.title,
      sourceDate: m.startedAt ?? m.createdAt,
      updatedAt: m.updatedAt,
      text: text || null,
    };
  });
};

const wikiPages: Loader = async (workspaceId, since, take, ids) => {
  const rows = await prisma.clientWikiPage.findMany({
    where: { wiki: { client: { workspaceId } }, ...after(since), ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, title: true, content: true, updatedAt: true, wiki: { select: { clientId: true } } },
    orderBy: { updatedAt: "asc" },
    take,
  });
  return rows.map((p) => {
    const text = typeof p.content === "string" ? p.content : jsonText(p.content).join("\n");
    return { sourceId: p.id, clientId: p.wiki.clientId, title: p.title, sourceDate: p.updatedAt, updatedAt: p.updatedAt, text: text.trim() || null };
  });
};

const textPages: Loader = async (workspaceId, since, take, ids) => {
  const rows = await prisma.wikiTextPage.findMany({
    where: { wiki: { client: { workspaceId } }, ...after(since), ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, title: true, content: true, teamOnly: true, archivedAt: true, updatedAt: true, wiki: { select: { clientId: true } } },
    orderBy: { updatedAt: "asc" },
    take,
  });
  return rows.map((p) => ({
    sourceId: p.id,
    clientId: p.wiki.clientId,
    title: p.title,
    sourceDate: p.updatedAt,
    updatedAt: p.updatedAt,
    text: p.archivedAt ? null : p.content.trim() || null,
    meta: { teamOnly: p.teamOnly },
  }));
};

const tasks: Loader = async (workspaceId, since, take, ids) => {
  const rows = await prisma.task.findMany({
    where: { workspaceId, ...after(since), ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, clientId: true, title: true, description: true, status: true, archivedAt: true, updatedAt: true },
    orderBy: { updatedAt: "asc" },
    take,
  });
  return rows.map((t) => ({
    sourceId: t.id,
    clientId: t.clientId,
    title: t.title,
    sourceDate: t.updatedAt,
    updatedAt: t.updatedAt,
    text: t.archivedAt ? null : [t.title, t.description ?? ""].join("\n\n").trim() || null,
    meta: { status: t.status },
  }));
};

const documents: Loader = async (workspaceId, since, take, ids) => {
  const rows = await prisma.document.findMany({
    where: { workspaceId, ...after(since), ...(ids ? { id: { in: ids } } : {}) },
    select: {
      id: true,
      clientId: true,
      title: true,
      summary: true,
      documentType: true,
      archivedAt: true,
      status: true,
      metadata: true,
      updatedAt: true,
      pressDoc: true,
      sections: { select: { key: true, title: true, description: true, data: true }, orderBy: { sortOrder: "asc" } },
    },
    orderBy: { updatedAt: "asc" },
    take,
  });
  return rows.map((d) => {
    const base = { sourceId: d.id, clientId: d.clientId, title: d.title, sourceDate: d.updatedAt, updatedAt: d.updatedAt, meta: { documentType: d.documentType } };
    if (d.archivedAt || d.status === "ARCHIVED") return { ...base, text: null };
    const parts: Array<{ text: string; price: boolean }> = [];
    if (d.summary?.trim()) parts.push({ text: d.summary.trim(), price: false });
    if (d.documentType === "PRESS") {
      const suite = (d.metadata as { pressSuite?: unknown } | null)?.pressSuite;
      const whole = typeof suite === "string" && PRICED_SUITE.has(suite);
      const body = d.pressDoc ? pressBody(d.pressDoc) : "";
      for (const para of body.split(/\n{2,}/)) {
        const t = para.trim();
        if (t) parts.push({ text: t, price: whole || MONEY_TEXT.test(t) });
      }
    } else {
      for (const s of d.sections) {
        const t = [s.title ?? "", s.description ?? "", ...jsonText(s.data)].join("\n").trim();
        if (t) parts.push({ text: t, price: PRICE_PART.test(`${s.key} ${s.title ?? ""}`) });
      }
    }
    const text = parts.map((p) => p.text).join("\n\n");
    return { ...base, text: text || null, parts };
  });
};

/** A Press document's text, or "" when the file can't be read (it is then indexed by its summary). */
function pressBody(bytes: Uint8Array): string {
  try {
    const part = unzipSync(bytes)["word/document.xml"];
    return part ? docxText(strFromU8(part)) : "";
  } catch {
    return "";
  }
}

export const LOADERS: Record<RowKnowledgeType, Loader> = {
  meeting: meetings,
  wiki: wikiPages,
  page: textPages,
  task: tasks,
  document: documents,
};

/** Which of these source ids still exist, for the sweep that removes passages of deleted sources. */
export async function existingIds(type: RowKnowledgeType, workspaceId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const select = { id: true } as const;
  const rows: Array<{ id: string }> =
    type === "meeting"
      ? // Foundry OS recordings count as gone (§430), so the daily sweep removes any passages
        // indexed before they were excluded, without waiting for the row to change.
        await prisma.meeting.findMany({ where: { workspaceId, id: { in: ids }, source: { not: "FOUNDRY_OS" } }, select })
      : type === "wiki"
        ? await prisma.clientWikiPage.findMany({ where: { wiki: { client: { workspaceId } }, id: { in: ids } }, select })
        : type === "page"
          ? await prisma.wikiTextPage.findMany({ where: { wiki: { client: { workspaceId } }, id: { in: ids } }, select })
          : type === "task"
            ? await prisma.task.findMany({ where: { workspaceId, id: { in: ids } }, select })
            : await prisma.document.findMany({ where: { workspaceId, id: { in: ids } }, select });
  return new Set(rows.map((r) => r.id));
}
