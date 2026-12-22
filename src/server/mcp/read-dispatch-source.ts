import { isExternalRole } from "@/types/auth";
import { isMemoryMacActor } from "@/server/mcp/auth";
import { prisma } from "@/lib/prisma";
import { disabledSources } from "@/lib/dispatch/sources";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { finaliseToolText } from "@/server/dispatch/assistant/redact";
import { openScope } from "@/server/dispatch/assistant/scope";
import { runTool } from "@/server/dispatch/assistant/tools";
import type { DispatchToolDeps } from "@/server/mcp/dispatch-tools";
import type { ToolDef } from "@/server/mcp/tool-kit";

// One read only. No model, stored turn, proposal, action, channel or arbitrary tool name.
const operations = {
  calendar: "my_calendar",
  github: "recent_commits",
  figma: "figma_frames",
  web: "capture_page",
  memory: "own_notes",
} as const;
type Source = keyof typeof operations;

function objectOf(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== "object" ||
    Object.keys(value).some((key) => !allowed.includes(key))) throw Error("Invalid request.");
  return value as Record<string, unknown>;
}

function readInput(source: Source, raw: unknown) {
  // runTool performs strict schema validation a second time, against the actual reader.
  const fields = {
    github: ["repo", "days"], figma: ["design", "frame"],
    calendar: ["days"], web: ["url", "device"], memory: [],
  };
  const args = objectOf(raw, fields[source]);
  if (source === "web") {
    if (typeof args.url !== "string" || args.url.length > 500) throw Error("Use a client page.");
    const url = new URL(args.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) {
      throw Error("Use a plain HTTPS address on the client's site.");
    }
    // The original capture tool enforces the client's platform allow-list and network guard.
  }
  if (args.days !== undefined && (typeof args.days !== "number" || !Number.isInteger(args.days) ||
    args.days < 1 || args.days > 14)) throw Error("Choose between 1 and 14 days.");
  return args;
}

export function dispatchSourceReader({ resolveClient, textResult }: DispatchToolDeps): ToolDef {
  return {
    name: "read_dispatch_source",
    description: "Read the asker's own Dispatch memories, or a scoped client's linked commits, design frames, website screenshot or calendar context. No AI turn or actions.",
    inputSchema: {
      type: "object", properties: {
        client: { type: "string", maxLength: 145 },
        source: { type: "string", enum: Object.keys(operations) },
        input: { type: "object", properties: {
          days: { type: "integer", minimum: 1, maximum: 14 },
          repo: { type: "string", maxLength: 140 },
          design: { type: "string", maxLength: 200 },
          frame: { type: "string", maxLength: 40 },
          url: { type: "string", maxLength: 500 },
          device: { type: "string", enum: ["desktop", "phone"] },
        }, additionalProperties: false },
      }, required: ["source", "input"], additionalProperties: false,
    },
    handler: async (user, raw) => {
      if (isExternalRole(user.role) || !isMemoryMacActor(user)) throw Error("Reader unavailable.");
      await assertAssistantAvailable(user);
      const req = objectOf(raw, ["source", "client", "input"]);
      if (typeof req.source !== "string" || !Object.prototype.hasOwnProperty.call(operations, req.source)) {
        throw Error("Unknown read.");
      }
      const source = req.source as Source;
      const input = readInput(source, req.input);
      const ws = await prisma.workspace.findUnique({ where: { id: user.workspaceId }, select: { dispatchConfig: true } });
      if (!ws) throw Error("Workspace unavailable.");
      const config = ws.dispatchConfig && typeof ws.dispatchConfig === "object" ? ws.dispatchConfig as Record<string, unknown> : {};
      const off = disabledSources(config.disabledSources);
      if (off.includes(source)) throw Error("Source disabled.");
      if (source === "memory") {
        if (req.client !== undefined) throw Error("Personal notes have no client.");
        // listMemories can migrate older notes. This endpoint must never migrate anything.
        const rows = await prisma.dispatchMemory.findMany({
          where: { workspaceId: user.workspaceId, userId: user.id },
          select: { text: true }, orderBy: { createdAt: "desc" }, take: 40,
        });
        return textResult({ source, text: finaliseToolText(rows.map((x) => x.text).join("\n"), { canSeeMoney: false, cap: 12000 }) });
      }
      if (typeof req.client !== "string" || !/^[a-zA-Z0-9_-]{1,145}$/.test(req.client)) throw Error("Choose a client.");
      const client = await resolveClient(user, req.client);
      // The shared resolver also accepts partial names. This reader requires an exact id or slug.
      if (req.client !== client.id && req.client !== client.slug) throw Error("Choose an exact client.");
      const scope = await openScope(user, { id: client.id }, "web");
      if (scope.company || scope.inChannel || scope.client.id !== client.id) throw Error("Not a client view.");
      const result = await runTool({ ...scope, canSeeMoney: false }, operations[source], input, {
        conversationId: "", imagesLeft: source === "web" ? 1 : 0, disabledSources: off,
      });
      if (result.isError || result.action || result.switchTo) throw Error("Read unavailable.");
      const image = source === "web" ? result.images?.[0] : undefined;
      if (image && (image.mediaType !== "image/jpeg" || image.data.length > 3300000)) throw Error("Unsupported capture.");
      return textResult({ source, text: finaliseToolText(result.text, {canSeeMoney: false, cap: 18000}), ...(image ? { image: { mediaType: image.mediaType, data: image.data } } : {}) });
    },
  };
}
