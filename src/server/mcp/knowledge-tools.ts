/**
 * Searching what Foundry knows, over MCP (§375). The same search Dispatch's `search_knowledge` tool
 * runs (`findInKnowledge`, src/server/knowledge/ask.ts), so Claude Desktop, the Foundry OS phone
 * assistant (which runs MCP tools as the person) and Dispatch get the same passages for the same
 * question.
 *
 * Access is the caller's own, exactly as Dispatch applies it: one client they can see, or every
 * client they can see; passages carrying prices left out unless they can see money; documents
 * re-checked against their document access. Internal people with Portal only: a guest never
 * reaches meeting transcripts or team-only Pages this way.
 */

import { z } from "zod";
import { KNOWLEDGE_TYPES } from "@/lib/knowledge";
import { isExternalRole, isSuperAdmin } from "@/types/auth";
import {
  ForbiddenError,
  canViewClientFinancials,
  canViewCosts,
  canViewRates,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { documentTypesFor } from "@/server/dispatch/access";
import { clientsVisibleTo, findInKnowledge } from "@/server/knowledge/ask";
import type { ToolDef } from "@/server/mcp/tool-kit";

type Result = Awaited<ReturnType<ToolDef["handler"]>>;

export interface KnowledgeToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => Result;
}

/** Who may search: an internal person with Portal (Super Admins always). */
export function maySearchKnowledge(user: Pick<EffectiveUser, "role" | "permissions">): boolean {
  if (isExternalRole(user.role)) return false;
  return isSuperAdmin(user.role) || user.permissions.includes("clients");
}

const searchSchema = z
  .object({
    query: z.string().trim().min(1).max(300),
    client: z.string().min(1).max(200).optional(),
    types: z.array(z.enum(KNOWLEDGE_TYPES)).max(KNOWLEDGE_TYPES.length).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export function buildKnowledgeTools({ resolveClient, textResult }: KnowledgeToolDeps): ToolDef[] {
  return [
    {
      name: "search_knowledge",
      description:
        "Search everything Foundry knows about one client, or every client you can see: meeting notes and " +
        "transcripts, wiki pages, Pages, tasks, documents, the client's internal Slack channel and the Drive files its wiki " +
        "shows, by meaning as well as by words. Use it for " +
        "\"what did we agree about X\", \"why did we decide Y\" or \"have we discussed Z\". Returns the best " +
        "passages with their source, client, date and id; open one with get_task, find_meetings, get_wiki_page, " +
        "get_text_page or get_document. Passages that carry prices are left out unless you can see costs. " +
        "The same search Dispatch uses. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "The question or words to search for (up to 300 characters)." },
          client: { type: "string", description: "Client slug, id or name. Leave out to search every client you can see." },
          types: { type: "array", items: { type: "string", enum: [...KNOWLEDGE_TYPES] }, description: "Only these kinds of source." },
          limit: { type: "integer", description: "Passages to return (default 8, at most 20)." },
        },
        required: ["query"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = searchSchema.parse(args);
        if (!maySearchKnowledge(user)) throw new ForbiddenError("Searching what Foundry knows needs access to Portal.");
        const one = p.client ? await resolveClient(user, p.client) : null;
        const clients = one ? new Map([[one.id, one.name]]) : await clientsVisibleTo(user);
        const found = await findInKnowledge(
          {
            user,
            canSeeMoney: canViewCosts(user) || canViewRates(user) || canViewClientFinancials(user),
            documentTypes: documentTypesFor(user),
          },
          { query: p.query, types: p.types, clients, limit: p.limit ?? 8 },
        );
        const where = one ? one.name : `${clients.size} client${clients.size === 1 ? "" : "s"}`;
        if (!found.hits.length) {
          return textResult(
            { hits: [] },
            found.indexEmpty
              ? "Foundry's knowledge index hasn't been built for this business yet. Until it has, use find_meetings, list_tasks, list_wiki or list_documents."
              : `Nothing Foundry holds on ${where} matches "${p.query}".`,
          );
        }
        return textResult(
          {
            searched: found.byMeaning ? "by meaning and by words" : "by words",
            hits: found.hits.map((h) => ({
              type: h.sourceType,
              id: h.sourceId,
              title: h.title,
              client: { id: h.clientId, name: h.clientName },
              date: h.date,
              ...(h.teamOnly ? { teamOnly: true } : {}),
              passage: h.snippet,
            })),
          },
          `${found.hits.length} passage${found.hits.length === 1 ? "" : "s"} from ${where}, best first.`,
        );
      },
    },
  ];
}
