/**
 * Every MCP tool carries annotations (title, readOnly, destructive, idempotent, openWorld), and
 * they agree with what the tool's name promises. The Claude and ChatGPT connector directories
 * review these; a tool without them is treated as a destructive write to the open world.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => ({ modulesRestricted: false, enabledModules: [], disabledModules: [] })) },
  },
}));

import { _testing, dispatch } from "../handler";
import { listedTool, toolAnnotations, toolTitle } from "../tool-annotations";
import { mcpToolUse } from "../tool-modules";
import type { EffectiveUser } from "@/server/auth/effective-user";

const TOOLS = _testing.TOOLS;
const KEYS = ["title", "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];

describe("MCP tool annotations", () => {
  it("finds the registry", () => {
    expect(TOOLS.length).toBeGreaterThan(100);
  });

  it("every registered tool has all five annotations, of the right types", () => {
    for (const t of TOOLS) {
      const a = toolAnnotations(t.name);
      expect(Object.keys(a).sort(), t.name).toEqual([...KEYS].sort());
      expect(typeof a.title, t.name).toBe("string");
      for (const k of KEYS.slice(1)) expect(typeof a[k as keyof typeof a], `${t.name}.${k}`).toBe("boolean");
    }
  });

  it("tools/list serves them, with a top-level title too", async () => {
    const user = { id: "u", workspaceId: "w", role: "SUPER_ADMIN", permissions: [] } as unknown as EffectiveUser;
    const res = await dispatch(user, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (res as { result: { tools: Array<Record<string, unknown>> } }).result.tools;
    expect(tools.length).toBe(TOOLS.length);
    for (const t of tools) {
      expect(t.annotations, String(t.name)).toEqual(toolAnnotations(String(t.name)));
      expect(t.title, String(t.name)).toBe((t.annotations as { title: string }).title);
    }
  });

  it("list_ and get_ tools are read-only, and so not destructive", () => {
    const reads = TOOLS.filter((t) => /^(list|get|search|find|read)_/.test(t.name));
    expect(reads.length).toBeGreaterThan(50);
    for (const t of reads) {
      const a = toolAnnotations(t.name);
      expect(a.readOnlyHint, t.name).toBe(true);
      expect(a.destructiveHint, t.name).toBe(false);
    }
  });

  it("delete_, remove_ and archive_ tools are destructive writes", () => {
    const deletes = TOOLS.filter((t) => /^(delete|remove|archive)_/.test(t.name));
    expect(deletes.length).toBeGreaterThan(20);
    for (const t of deletes) {
      const a = toolAnnotations(t.name);
      expect(a.readOnlyHint, t.name).toBe(false);
      expect(a.destructiveHint, t.name).toBe(true);
    }
  });

  it("create_ and add_ tools are additive writes, not destructive", () => {
    const creates = TOOLS.filter((t) => /^(create|add)_/.test(t.name));
    for (const t of creates) {
      const a = toolAnnotations(t.name);
      expect(a.readOnlyHint, t.name).toBe(false);
      expect(a.destructiveHint, t.name).toBe(false);
    }
  });

  it("a tool the billing gate counts as a write is never annotated read-only, except a draft that saves nothing", () => {
    for (const t of TOOLS) {
      if (mcpToolUse(t.name) === "write" && !t.name.startsWith("draft_")) {
        expect(toolAnnotations(t.name).readOnlyHint, t.name).toBe(false);
      }
    }
    expect(toolAnnotations("draft_update").readOnlyHint).toBe(true);
  });

  it("a write tool nobody has classified defaults to destructive and not idempotent", () => {
    expect(toolAnnotations("frobnicate_client")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it("set_ and update_ are idempotent unless they add something each time", () => {
    expect(toolAnnotations("update_task").idempotentHint).toBe(true);
    expect(toolAnnotations("set_cost_line").idempotentHint).toBe(true);
    expect(toolAnnotations("set_dispatch_approved_answer").idempotentHint).toBe(false);
    expect(toolAnnotations("upsert_chart").idempotentHint).toBe(false);
    expect(toolAnnotations("create_task").idempotentHint).toBe(false);
  });

  it("tools that reach outside Foundry say so, and plain record tools don't", () => {
    for (const n of ["pulse_scan", "send_press_for_signature", "comment_request", "get_calendar_events", "ask_dispatch"]) {
      expect(toolAnnotations(n).openWorldHint, n).toBe(true);
    }
    for (const n of ["list_clients", "create_task", "update_task", "delete_task"]) {
      expect(toolAnnotations(n).openWorldHint, n).toBe(false);
    }
  });

  it("every open-world tool named in the annotations module is a real tool", () => {
    const names = new Set(TOOLS.map((t) => t.name));
    // A typo in the set would silently mark nothing open-world.
    const src = readFileSync(join(process.cwd(), "src/server/mcp/tool-annotations.ts"), "utf8");
    const quoted = [...src.matchAll(/^\s+"([a-z_]+)",/gm)].map((m) => m[1]).filter((n) => !n.endsWith("_"));
    expect(quoted.length).toBeGreaterThan(30);
    const unknown = quoted.filter((n) => !names.has(n));
    expect(unknown, `not registered tools: ${unknown.join(", ")}`).toEqual([]);
  });

  it("titles are human words: capitalised, spaced, no underscores", () => {
    for (const t of TOOLS) {
      const title = toolTitle(t.name);
      expect(title, t.name).not.toMatch(/_/);
      expect(title, t.name).toMatch(/^[A-Z]/);
      expect(title.length, t.name).toBeLessThanOrEqual(60);
      expect(title, t.name).toMatch(/^[A-Za-z' ]+$/);
    }
    expect(toolTitle("list_clients")).toBe("List clients");
    expect(toolTitle("whoami")).toBe("Who am I");
    expect(toolTitle("get_hr_overview")).toBe("Get HR overview");
  });

  it("listedTool keeps the name, description and schema exactly as registered", () => {
    const t = TOOLS[0];
    const listed = listedTool(t);
    expect(listed.name).toBe(t.name);
    expect(listed.description).toBe(t.description);
    expect(listed.inputSchema).toBe(t.inputSchema);
  });
});
