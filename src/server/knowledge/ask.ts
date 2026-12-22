/**
 * One way to search what Foundry knows (§375). Dispatch's `search_knowledge` tool, the MCP's
 * `search_knowledge` and, through the MCP tool, the Foundry OS phone assistant all call
 * `findInKnowledge`, so a question gets the same passages whichever way it is asked.
 *
 * The caller says who is asking and which clients they may see; this decides nothing about
 * access on its own beyond what the asker carries:
 *   - only the clients passed are searched (one client, or every client the person can see:
 *     `clientsVisibleTo`);
 *   - passages that carry prices are left out for anyone who can't see money (§364), and any
 *     figure left in a snippet is hidden too, with credentials, as Dispatch hides them;
 *   - documents are re-checked against the asker's own document access, whatever the index holds.
 */

import { prisma } from "@/lib/prisma";
import { dispatchDocumentWhere } from "@/lib/document-access";
import { searchTerms } from "@/lib/dispatch/library";
import { taskRef } from "@/lib/format";
import { KNOWLEDGE_LABEL, searchableTypes, type KnowledgeType } from "@/lib/knowledge";
import { redactMoney, redactSecrets } from "@/server/dispatch/assistant/redact";
import type { EffectiveUser } from "@/server/auth/effective-user";
import type { DocumentType } from "@prisma/client";

export interface KnowledgeAsker {
  user: EffectiveUser;
  /** Costs, prices, rates or client financials: any one is enough to see figures. */
  canSeeMoney: boolean;
  /** The document types the asker may open (Dispatch's `documentTypesFor`). */
  documentTypes: readonly DocumentType[];
  /** Answering in a Slack channel: only documents the whole workspace may see. */
  inChannel?: boolean;
}

export interface KnowledgeRequest {
  query: string;
  /** The local pilot must never request a cloud embedding. */
  wordsOnly?: boolean;
  types?: KnowledgeType[];
  /** Restrict candidates before ranking. An empty list matches nothing. */
  sourceIds?: string[];
  /** The clients to search, id → name. Empty: nothing is searched. */
  clients: ReadonlyMap<string, string>;
  /** Hits returned, best first (at most 20). */
  limit?: number;
  /** The sources switched off in Dispatch → Knowledge base, when the caller already has them;
   * otherwise they are read from the workspace. */
  disabledSources?: readonly string[];
}

export interface KnowledgeFound {
  sourceType: KnowledgeType;
  sourceId: string;
  /** What to pass to the tool that opens it: the task's short ref, or the id. */
  ref: string;
  /** "Meeting", "Wiki page", … */
  label: string;
  title: string;
  clientId: string;
  clientName: string;
  /** YYYY-MM-DD. */
  date: string;
  teamOnly: boolean;
  snippet: string;
}

export interface KnowledgeAnswer {
  hits: KnowledgeFound[];
  /** Searched by meaning (embeddings) as well as by words. */
  byMeaning: boolean;
  /** Nothing has been indexed for this business yet (the cron hasn't run, or there's nothing). */
  indexEmpty: boolean;
  /** Every kind asked for is switched off in Dispatch → Knowledge base (§373). */
  switchedOff?: boolean;
}

/** Every client this person may see, id → name: all of them, or the ones they're assigned to. */
export async function clientsVisibleTo(user: EffectiveUser): Promise<Map<string, string>> {
  const { canSeeAllClients } = await import("@/server/auth/effective-user");
  const { assignedClientIds } = await import("@/server/tasks");
  const rows = await prisma.workspaceClient.findMany({
    where: { workspaceId: user.workspaceId, ...(canSeeAllClients(user) ? {} : { id: { in: await assignedClientIds(user) } }) },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** What opens a passage's source: a task's short ref, a Drive file's own id (read_drive_file), else its id. */
function refFor(h: { sourceType: string; sourceId: string; meta: Record<string, unknown> | null }): string {
  if (h.sourceType === "task") return `ref ${taskRef(h.sourceId).replace(/^#/, "")}`;
  const fileId = h.meta?.fileId;
  if (h.sourceType === "drive" && typeof fileId === "string") return fileId;
  return h.sourceId;
}

const day = (d: Date) => (Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10));

/** A window of the passage around the first word of the question that it holds. Pure. */
export function knowledgeSnippet(text: string, query: string, width = 320): string {
  const terms = searchTerms(query);
  const lower = text.toLowerCase();
  const at = terms.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - 100);
  return (start > 0 ? "…" : "") + text.slice(start, start + width).replace(/\s+/g, " ") + (start + width < text.length ? "…" : "");
}

export async function findInKnowledge(asker: KnowledgeAsker, req: KnowledgeRequest): Promise<KnowledgeAnswer> {
  const { searchKnowledge, hasEmbeddings, knowledgeStats } = await import("@/server/knowledge/search");
  const { embedQuestion } = await import("@/server/knowledge/index");
  const { EMBEDDER_SELECT, chooseEmbedder } = await import("@/server/knowledge/embed");
  const { disabledSources } = await import("@/lib/dispatch/sources");
  const ws = asker.user.workspaceId;
  const limit = Math.min(Math.max(req.limit ?? 8, 1), 20);

  const row = await prisma.workspace.findUnique({ where: { id: ws }, select: { ...EMBEDDER_SELECT, dispatchConfig: true } });
  // Slack and Drive passages only while their source is on in Dispatch → Knowledge base (§373),
  // whichever way the question comes in.
  const config = row?.dispatchConfig && typeof row.dispatchConfig === "object" ? (row.dispatchConfig as Record<string, unknown>) : {};
  const types = searchableTypes(req.disabledSources ?? disabledSources(config.disabledSources), req.types);
  if (!types.length) return { hits: [], byMeaning: false, indexEmpty: false, switchedOff: true };

  // The question is embedded only with this business's OWN key, never another's (§364), and
  // compared only with passages the same model embedded (§373).
  const embedder = req.wordsOnly ? null : chooseEmbedder(row);
  const embedding = embedder && (await hasEmbeddings(ws, embedder.model)) ? await embedQuestion(ws, embedder, req.query) : null;
  const raw = await searchKnowledge({
    workspaceId: ws,
    clientIds: [...req.clients.keys()],
    sourceIds: req.sourceIds,
    question: req.query,
    types,
    allowPrices: asker.canSeeMoney,
    questionEmbedding: embedding,
    embeddingModel: embedding ? embedder?.model : null,
    limit: limit + 4,
  });

  // Documents the asker can't open are dropped, whatever the index holds.
  const docIds = [...new Set(raw.filter((h) => h.sourceType === "document").map((h) => h.sourceId))];
  const visibleDocs = docIds.length
    ? new Set(
        (
          await prisma.document.findMany({
            where: { AND: [{ id: { in: docIds }, workspaceId: ws, documentType: { in: [...asker.documentTypes] } }, dispatchDocumentWhere(asker.user, asker.inChannel)] },
            select: { id: true },
          })
        ).map((d) => d.id),
      )
    : new Set<string>();
  const kept = raw.filter((h) => h.sourceType !== "document" || visibleDocs.has(h.sourceId)).slice(0, limit);

  const indexEmpty = kept.length ? false : !(await knowledgeStats(ws)).passages;
  const tidy = (t: string) => (asker.canSeeMoney ? redactSecrets(t) : redactMoney(redactSecrets(t)));
  return {
    byMeaning: !!embedding,
    indexEmpty,
    hits: kept.map((h) => ({
      sourceType: h.sourceType,
      sourceId: h.sourceId,
      ref: refFor(h),
      label: KNOWLEDGE_LABEL[h.sourceType] ?? h.sourceType,
      title: h.title,
      clientId: h.clientId,
      clientName: req.clients.get(h.clientId) ?? "a client",
      date: day(h.sourceDate),
      teamOnly: !!(h.meta && (h.meta as { teamOnly?: unknown }).teamOnly),
      snippet: tidy(knowledgeSnippet(h.text, req.query)),
    })),
  };
}
