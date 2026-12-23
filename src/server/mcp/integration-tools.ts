/**
 * MCP tools for a client's integrations (§445): what's connected, syncing, adding one, the AI
 * collector, and the items waiting for a person. Through these, Dispatch does the same for an
 * Admin (tools-foundry.ts): "go through this doc and bring back the work for Acme" becomes a
 * Confirm card, then collect_work_items.
 *
 * Admins and Super Admins only, on a client they can see: the bar the Portal card's routes set
 * (requireIntegrationAdmin). Everything goes through the functions those routes call. No tool
 * takes or returns a key: a client pastes theirs on their own connect link.
 */

import { z } from "zod";
import { assertAtLeastAdmin, type EffectiveUser } from "@/server/auth/effective-user";
import { assertClientAccess } from "@/server/client-assignments";
import { COLLECT_LIMITS } from "@/lib/integrations/collect";
import { PROVIDERS, providerInfo, usesConnectLink, type IntegrationProviderId } from "@/lib/integrations/providers";
import { createCollector, createConnectLink, disconnectConnection, listClientConnections } from "@/server/integrations/connections";
import { decideReviews, listReviews } from "@/server/integrations/reviews";
import { runConnectionSync } from "@/server/integrations/sync";
import { integrationDecisionsSchema } from "@/server/validators";
import type { ToolCallResult, ToolDef } from "@/server/mcp/tool-kit";
import type { IntegrationConnectionDTO } from "@/types/integrations";

export interface IntegrationToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

/** How long a call waits for a sync before saying it's carrying on without it. */
const WAIT_MS = 50_000;

type Linkable = Exclude<IntegrationProviderId, "AI">;
const LINKABLE = PROVIDERS.filter((p) => usesConnectLink(p.id)).map((p) => p.id) as [Linkable, ...Linkable[]];

const clientRef = z.string().trim().min(1);
const connectionRef = z.object({ client: clientRef, connection: z.string().trim().min(1) }).strict();
const listReviewsSchema = connectionRef.extend({ page: z.number().int().min(1).optional() });
const decideSchema = connectionRef.extend({ decisions: integrationDecisionsSchema.shape.decisions });
const linkSchema = z.object({ client: clientRef, tool: z.enum(LINKABLE) }).strict();
const collectSchema = z
  .object({
    client: clientRef,
    links: z.array(z.string().trim().min(1).max(2000)).max(COLLECT_LIMITS.links).optional(),
    text: z.string().max(COLLECT_LIMITS.text).optional(),
    brief: z.string().trim().max(COLLECT_LIMITS.brief).optional(),
    name: z.string().trim().max(120).optional(),
  })
  .strict();

const CLIENT = { type: "string", description: "Client name, slug or id." };
const CONNECTION = { type: "string", description: "Connection id from list_integrations, or its exact name." };

function out(c: IntegrationConnectionDTO) {
  return {
    id: c.id,
    tool: providerInfo(c.provider).label,
    name: c.scopeName,
    status: c.status,
    lastSyncedAt: c.lastSyncedAt,
    problem: c.lastSyncError,
    linkedCards: c.linkedCount,
    waitingForReview: c.reviewCount,
    sendsFoundryChanges: c.sendChanges,
    changesNotTaken: c.stuckCount,
    notTaken: c.stuck,
    lastRun: c.lastSyncStats,
  };
}

export function buildIntegrationTools({ resolveClient, textResult }: IntegrationToolDeps): ToolDef[] {
  /** The client, once this person may manage its integrations. */
  async function clientFor(user: EffectiveUser, ref: string) {
    assertAtLeastAdmin(user);
    const client = await resolveClient(user, ref);
    await assertClientAccess(user, client.id);
    return client;
  }

  async function connectionFor(user: EffectiveUser, clientId: string, clientName: string, ref: string) {
    const all = await listClientConnections(user.workspaceId, clientId);
    const byId = all.find((c) => c.id === ref);
    if (byId) return byId;
    const named = all.filter((c) => (c.scopeName ?? "").toLowerCase() === ref.toLowerCase());
    if (named.length === 1) return named[0];
    if (named.length > 1) throw new Error(`${clientName} has ${named.length} connections called "${ref}". Pass the id from list_integrations.`);
    throw new Error(`No connection "${ref}" on ${clientName}. ${all.length ? `It has: ${all.map((c) => c.scopeName ?? providerInfo(c.provider).label).join(", ")}.` : "It has none yet."}`);
  }

  /** Run a sync, but don't hold the call open for a big one: it carries on by itself. */
  async function syncAndWait(id: string): Promise<"done" | "running"> {
    const run = runConnectionSync(id, { retry: true });
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<"running">((r) => {
      timer = setTimeout(() => r("running"), WAIT_MS);
    });
    try {
      const first = await Promise.race([run, waited]);
      if (first === "running") {
        // Its result, good or bad, is recorded on the connection.
        run.catch((err: unknown) => console.error("[integrations] sync failed", { id, error: (err as Error).message }));
        return "running";
      }
      if (first.status === "busy") return "running";
      if (first.status === "skipped") throw new Error(`Nothing to sync: ${first.reason}.`);
      return "done";
    } finally {
      clearTimeout(timer);
    }
  }

  return [
    {
      name: "list_integrations",
      description:
        "List a client's integrations: the outside tools feeding their board (Jira, Linear, GitHub Issues, Trello, Asana, ClickUp, a data feed, the AI collector), whether each is connected, when it last synced, any problem, how many cards it's linked to and how many items are waiting for review. Admins only.",
      inputSchema: { type: "object", properties: { client: CLIENT }, required: ["client"], additionalProperties: false },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const client = await clientFor(user, z.object({ client: clientRef }).strict().parse(args).client);
        const all = await listClientConnections(user.workspaceId, client.id);
        const waiting = all.reduce((n, c) => n + c.reviewCount, 0);
        return textResult({ integrations: all.map(out) }, all.length ? `${client.name} has ${all.length} integration${all.length === 1 ? "" : "s"}${waiting ? `, with ${waiting} item${waiting === 1 ? "" : "s"} waiting for review` : ""}.` : `${client.name} has no integrations.`);
      },
    },
    {
      name: "create_integration_link",
      description:
        "Make a link the client opens to connect one of their tools to their board: they sign in or paste their key there and pick a project. The link lasts 14 days. Nothing is sent to the client; pass the link on yourself. Never ask anyone for a key or password. Admins only.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT, tool: { type: "string", enum: LINKABLE, description: "Which tool. FEED is any JSON or CSV address." } },
        required: ["client", "tool"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const input = linkSchema.parse(args);
        const client = await clientFor(user, input.client);
        const made = await createConnectLink({ workspaceId: user.workspaceId, clientId: client.id, actorId: user.id, provider: input.tool });
        return textResult({ connectUrl: made.connectUrl, integration: out(made.connection) }, `Link for ${client.name} to connect ${providerInfo(input.tool).label}: ${made.connectUrl}`);
      },
    },
    {
      name: "sync_integration",
      description:
        "Sync one of a client's integrations now instead of waiting for the five-minute schedule: new items become cards (or link to a card with the same title), and changes in the client's tool come across. If the connection sends Foundry's changes (Jira), edits made here go to the client's tool too. For an AI collector, reads its sources again. Admins only.",
      inputSchema: { type: "object", properties: { client: CLIENT, connection: CONNECTION }, required: ["client", "connection"], additionalProperties: false },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const input = connectionRef.parse(args);
        const client = await clientFor(user, input.client);
        const c = await connectionFor(user, client.id, client.name, input.connection);
        const state = await syncAndWait(c.id);
        const after = await connectionFor(user, client.id, client.name, c.id);
        return textResult(out(after), state === "running" ? "It's still running. list_integrations shows when it's done." : "Synced.");
      },
    },
    {
      name: "collect_work_items",
      description:
        "Send the AI to read up to five public links (web pages, PDFs, Word, Excel or PowerPoint files) and/or pasted text, and bring back the pieces of work they describe for a client. Nothing goes on the board: every item waits for review (list_integration_reviews, decide_integration_reviews), matched against the cards already there. Each item quotes the words it came from. Costs AI budget. Admins only.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT,
          links: { type: "array", items: { type: "string" }, maxItems: COLLECT_LIMITS.links, description: "Public addresses to read. A page behind a sign-in can't be read." },
          text: { type: "string", maxLength: COLLECT_LIMITS.text, description: "Text to read: an email, notes, a brief." },
          brief: { type: "string", maxLength: COLLECT_LIMITS.brief, description: "What to look for, if not everything." },
          name: { type: "string", maxLength: 120, description: "What to call this source on the client's page." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const input = collectSchema.parse(args);
        const client = await clientFor(user, input.client);
        const c = await createCollector({ workspaceId: user.workspaceId, clientId: client.id, actorId: user.id, name: input.name, links: input.links ?? [], text: input.text, brief: input.brief });
        const state = await syncAndWait(c.id);
        if (state === "running") return textResult({ integration: out(c) }, "Still reading. list_integration_reviews will have what it finds.");
        const page = await listReviews({ workspaceId: user.workspaceId, clientId: client.id, connectionId: c.id });
        const after = await connectionFor(user, client.id, client.name, c.id);
        return textResult({ integration: out(after), ...page }, `Found ${page.total} item${page.total === 1 ? "" : "s"} for ${client.name}. ${page.total ? "They're waiting for review; nothing is on the board yet." : ""}`.trim());
      },
    },
    {
      name: "list_integration_reviews",
      description: "List the items from one of a client's integrations that are waiting for a person: near matches to a card already on the board, and everything the AI collected. Ten a page. Admins only.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT, connection: CONNECTION, page: { type: "integer", minimum: 1, description: "Page number, from 1." } },
        required: ["client", "connection"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const input = listReviewsSchema.parse(args);
        const client = await clientFor(user, input.client);
        const c = await connectionFor(user, client.id, client.name, input.connection);
        const page = await listReviews({ workspaceId: user.workspaceId, clientId: client.id, connectionId: c.id }, (input.page ?? 1) - 1);
        return textResult({ ...page, page: page.page + 1 }, `${page.total} waiting for review.`);
      },
    },
    {
      name: "decide_integration_reviews",
      description:
        "Decide what items waiting for review are: link one to a card already on the board (the card isn't changed), create a new card, or skip it for good. Use the review ids and suggested taskIds from list_integration_reviews. Admins only.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT,
          connection: CONNECTION,
          decisions: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "The review's id." },
                action: { type: "string", enum: ["link", "create", "skip"] },
                taskId: { type: "string", description: "The card to link to. Only with link." },
              },
              required: ["id", "action"],
              additionalProperties: false,
            },
          },
        },
        required: ["client", "connection", "decisions"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const input = decideSchema.parse(args);
        const client = await clientFor(user, input.client);
        const c = await connectionFor(user, client.id, client.name, input.connection);
        const r = await decideReviews({ workspaceId: user.workspaceId, clientId: client.id, connectionId: c.id }, input.decisions, user.id);
        return textResult(r, `${r.created} created, ${r.linked} linked, ${r.skipped} skipped${r.failed.length ? `, ${r.failed.length} couldn't be done` : ""}.`);
      },
    },
    {
      name: "disconnect_integration",
      description: "Switch off one of a client's integrations: syncing stops and its key is deleted from Foundry. Its cards stay on the board and stay linked, so connecting again carries on. Admins only.",
      inputSchema: { type: "object", properties: { client: CLIENT, connection: CONNECTION }, required: ["client", "connection"], additionalProperties: false },
      handler: async (user, args) => {
        assertAtLeastAdmin(user);
        const input = connectionRef.parse(args);
        const client = await clientFor(user, input.client);
        const c = await connectionFor(user, client.id, client.name, input.connection);
        await disconnectConnection({ workspaceId: user.workspaceId, clientId: client.id, connectionId: c.id, actorId: user.id });
        return textResult({ id: c.id, status: "DISCONNECTED" }, `Disconnected ${c.scopeName ?? providerInfo(c.provider).label} from ${client.name}.`);
      },
    },
  ];
}
