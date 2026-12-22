/**
 * Every Foundry action, for Admins and Super Admins (§243): Dispatch as a second brain over the
 * whole of Foundry. Two tools rather than ~150: `foundry_find` looks an action up by what the
 * person wants to do (name, description, inputs), and `foundry` runs it as them, through the same
 * MCP tools Claude Desktop and the Foundry OS assistant use, so each one applies the person's own
 * permissions exactly as it does there.
 *
 *  - A read (list_, get_, find_…) runs straight away.
 *  - Anything that changes something (create, update, delete, publish, run) becomes a Confirm card
 *    showing what will happen; nothing changes until the person clicks Confirm (actions.ts,
 *    kind "foundry"), and their access is checked again then. A delete says it can't be undone, and
 *    anything the client will see says so.
 *  - Never in a Slack channel: an admin's whole-workspace view isn't for everyone in a channel.
 *  - Everyone else gets a polite no, so the tool list (the cached prefix) is the same for all.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { asSource } from "@/lib/dispatch/prompt";
import { findActions, isClientVisibleAction, isDestructiveAction, isReadAction } from "@/lib/dispatch/foundry-actions";
import type { DispatchScope } from "./scope";
import type { DispatchTool, ToolContext, ToolOutcome } from "./tools";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

function tool<S extends z.ZodTypeAny>(t: DispatchTool<S>): DispatchTool {
  return t as unknown as DispatchTool;
}

/** Why this person can't use the whole-of-Foundry tools here, or null when they can. */
export function fullAccessRefusal(scope: Pick<DispatchScope, "isAdmin" | "inChannel">): string | null {
  if (!scope.isAdmin) {
    return "Only Admins and Super Admins can use Foundry's full set of actions through Dispatch. Use the other tools, and say plainly what you can't do for this person.";
  }
  if (scope.inChannel) {
    return "Not in a channel: everyone here would see the answer. The person can ask in a direct message to Foundry or in the app.";
  }
  return null;
}

async function catalog() {
  const { mcpToolCatalog } = await import("@/server/mcp/handler");
  return mcpToolCatalog();
}

/** The schema, cut down to what the model needs to call it (names, types, enums, what's required). */
function compactSchema(schema: Record<string, unknown>): string {
  const props = (schema.properties ?? {}) as Record<string, { type?: unknown; enum?: unknown; description?: unknown }>;
  const required = new Set((schema.required as string[] | undefined) ?? []);
  return Object.entries(props)
    .map(([k, v]) => {
      const type = Array.isArray(v.enum) ? (v.enum as unknown[]).map(String).join("|") : String(v.type ?? "any");
      const desc = typeof v.description === "string" ? ` (${v.description.slice(0, 120)})` : "";
      return `${k}${required.has(k) ? "" : "?"}: ${type}${desc}`;
    })
    .join("; ");
}

const foundryFind = tool({
  name: "foundry_find",
  description:
    "Admins only. Find the Foundry action for something the person wants done or looked up, anywhere in Foundry (clients, tasks, wiki, documents, releases, requests, Launchpad, estimates, monitors, Pulse, code handover, changelog, team, and more). Returns matching actions with what they do and their inputs. Then call foundry with one of them.",
  input_schema: obj({ query: { type: "string", description: "What they want, in a few words: 'delete a task', 'publish weekly update', 'wiki page'." } }, ["query"]),
  schema: z.object({ query: z.string().min(1).max(200) }).strict(),
  status: "Looking for the right Foundry action",
  codeSized: true,
  async run(scope, { query }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const all = await catalog();
    const hits = findActions(all, query, 8);
    if (!hits.length) return { text: `No Foundry action matches "${query}". Try other words, or say it can't be done from here.` };
    const rows = hits.map((h) => {
      const t = all.find((x) => x.name === h.name)!;
      const kind = isReadAction(t.name) ? "reads" : isDestructiveAction(t.name) ? "DELETES (needs confirming)" : "changes (needs confirming)";
      return `- ${t.name} [${kind}${isClientVisibleAction(t.name) ? ", client sees it" : ""}]: ${t.description.slice(0, 400)}\n  inputs: ${compactSchema(t.inputSchema) || "none"}`;
    });
    return { text: asSource("foundry_actions", query, rows.join("\n")) };
  },
});

const foundry = tool({
  name: "foundry",
  description:
    "Admins only. Run one Foundry action by name (find it with foundry_find first) with its inputs. Reads come back straight away; anything that changes something becomes a Confirm card the person clicks, and nothing happens until they do.",
  input_schema: obj(
    {
      action: { type: "string", description: "The action's name, from foundry_find." },
      input: { type: "object", description: "Its inputs, as foundry_find listed them.", additionalProperties: true },
    },
    ["action"],
  ),
  schema: z.object({ action: z.string().min(1).max(80), input: z.record(z.string(), z.unknown()).optional() }).strict(),
  status: "Working in Foundry",
  codeSized: true,
  async run(scope, { action, input }, ctx) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const { mcpToolByName } = await import("@/server/mcp/handler");
    const t = mcpToolByName(action);
    if (!t) return { text: `There's no Foundry action called ${action}. Use foundry_find.`, isError: true };
    // The same module check the MCP makes (§270): not a tool for a product this business lacks.
    const { mcpToolAllowed, mcpToolRefusal, mcpWorkspaceModules } = await import("@/server/mcp/tool-modules");
    if (!mcpToolAllowed(action, await mcpWorkspaceModules(scope.user.workspaceId))) {
      return { text: mcpToolRefusal(action), isError: true };
    }
    const args = input ?? {};

    if (isReadAction(action)) {
      const res = await t.handler(scope.user, args);
      const text = res.content.map((c) => c.text).join("\n");
      return { text: asSource("foundry", action, text), isError: res.isError };
    }
    return proposeFoundryAction(scope, ctx, action, args);
  },
});

/** A change becomes a pending action the person confirms (actions.ts, kind "foundry"). */
async function proposeFoundryAction(scope: DispatchScope, ctx: ToolContext, action: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const { describeWrite } = await import("@/server/os/assistant");
  const title = describeWrite(action, args);
  const lines = Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .slice(0, 8)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v.slice(0, 160) : JSON.stringify(v).slice(0, 160)}`);
  if (isDestructiveAction(action)) lines.push("This can't be undone.");
  if (isClientVisibleAction(action)) lines.push("Your client will see this.");
  const card = { title, lines };
  const row = await prisma.dispatchAction.create({
    data: {
      workspaceId: scope.user.workspaceId,
      conversationId: ctx.conversationId,
      userId: scope.user.id,
      clientId: scope.client.id,
      kind: "foundry",
      payload: { action, input: args, card } as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return {
    text: `Proposed (not done yet): ${title}. It's waiting for ${scope.user.name ?? "the person"} to click Confirm; don't say it's done.`,
    action: { id: row.id, kind: "foundry", title, lines },
  };
}

export const FOUNDRY_TOOLS: readonly DispatchTool[] = [foundryFind, foundry];
