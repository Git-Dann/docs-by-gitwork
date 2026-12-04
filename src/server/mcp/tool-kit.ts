/**
 * The pieces every MCP tool needs, in one place.
 *
 * `ToolDef`, `textResult` and `stripHeavyMedia` lived in `handler.ts`, which is fine while every
 * tool is declared in that one file — and it is now ~4,000 lines. Moving them here lets a tool
 * live in its own module without importing `handler.ts`, which would be a runtime cycle
 * (handler → tools → handler). Nothing here knows about any particular tool.
 */

import type { EffectiveUser } from "@/server/auth/effective-user";

export type ToolCallResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

export type ToolDef = {
  name: string;
  description: string;
  /** Hand-written JSON Schema served at tools/list (matches what zod validates). */
  inputSchema: Record<string, unknown>;
  /** Runtime arg validation; throws ZodError on mismatch (handled as a tool error). */
  handler: (user: EffectiveUser, args: unknown) => Promise<ToolCallResult>;
};

// Avatars/logos are stored as base64 `data:` URL strings on some users, and a
// task carries one per assignee + creator — so a single list_tasks response
// ballooned to ~12.6M chars of embedded images. Claude has no use for image
// data, so strip it from EVERY tool payload here rather than per-tool: drop
// avatar/logo fields entirely and null out any stray `data:` URL string.
const HEAVY_MEDIA_KEYS = new Set(["avatarUrl", "logoUri", "clientLogoUri"]);

export function stripHeavyMedia(value: unknown): unknown {
  if (typeof value === "string") {
    return value.startsWith("data:") ? null : value;
  }
  if (Array.isArray(value)) return value.map(stripHeavyMedia);
  if (value && typeof value === "object") {
    // Leave non-plain objects (Date, Buffer, class instances) untouched so
    // JSON.stringify still serialises them correctly (e.g. Date → ISO string).
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (HEAVY_MEDIA_KEYS.has(k)) continue; // drop avatar/logo fields entirely
      out[k] = stripHeavyMedia(v);
    }
    return out;
  }
  return value;
}

export function textResult(payload: unknown, summary?: string): ToolCallResult {
  const body =
    typeof payload === "string" ? payload : JSON.stringify(stripHeavyMedia(payload), null, 2);
  const text = summary ? `${summary}\n\n${body}` : body;
  return { content: [{ type: "text", text }] };
}
