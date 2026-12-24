/**
 * One MCP tool: every client's work that needs a look (§482). Anyone inside the business who has
 * Portal, for the clients they can open; the reading and the gate are src/server/client-work.ts.
 */

import { z } from "zod";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { providerInfo } from "@/lib/integrations/providers";
import { WORK_GROUPS, workWhy } from "@/lib/tasks/client-work";
import { assertClientWork, loadClientWork } from "@/server/client-work";
import type { ToolCallResult, ToolDef } from "@/server/mcp/tool-kit";

export interface ClientWorkToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

const workSchema = z
  .object({ show: z.enum(WORK_GROUPS).optional(), client: z.string().trim().min(1).optional(), limit: z.number().int().min(1).max(200).optional() })
  .strict();

export function buildClientWorkTools({ resolveClient, textResult }: ClientWorkToolDeps): ToolDef[] {
  return [
    {
      name: "list_client_work",
      description:
        "What needs a look across every active client you can open, whichever tool it's planned in: tasks that are late, waiting on the client (with what they were asked), answered by the client, stuck in progress, or due this week, plus each client's totals. Use it before going client by client.",
      inputSchema: {
        type: "object",
        properties: { show: { type: "string", enum: [...WORK_GROUPS], description: "Only one group. Default: all." }, client: { type: "string", description: "Only this client: name, slug or id." }, limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 50." } },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientWork(user);
        const input = workSchema.parse(args ?? {});
        const only = input.client ? (await resolveClient(user, input.client)).id : null;
        const work = await loadClientWork(user);
        const clients = work.clients.filter((c) => !only || c.id === only);
        const name = new Map(clients.map((c) => [c.id, c.name]));
        const all = work.items.filter((i) => name.has(i.clientId) && (!input.show || i.group === input.show));
        const tasks = all.slice(0, input.limit ?? 50).map((i) => ({
          id: i.id,
          title: i.title,
          client: name.get(i.clientId),
          group: i.group,
          why: workWhy(i),
          status: i.status,
          priority: i.priority,
          people: i.people.map((p) => p.name),
          askedTheClient: i.ask,
          tool: i.tool ? { name: providerInfo(i.tool.provider).label, key: i.tool.key } : null,
        }));
        const totals = clients.map((c) => ({ client: c.name, slug: c.slug, open: c.open, ...c.counts }));
        return textResult({ tasks, totals }, all.length ? `${all.length} task${all.length === 1 ? "" : "s"} need${all.length === 1 ? "s" : ""} a look${all.length > tasks.length ? `; the first ${tasks.length} are listed` : ""}.` : "Nothing late, stuck or waiting.");
      },
    },
  ];
}
