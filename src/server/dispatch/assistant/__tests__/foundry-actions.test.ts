/**
 * Dispatch for Admins and Super Admins reaches every Foundry action (§243): every action is either a
 * read (runs straight away) or a change (becomes a Confirm card), every delete is a change that says
 * it can't be undone, only Admins and Super Admins get in, and never in a channel.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { mcpToolCatalog } from "@/server/mcp/handler";
import { READ_TOOLS } from "@/server/os/assistant";
import { findActions, isClientVisibleAction, isDestructiveAction, isReadAction } from "@/lib/dispatch/foundry-actions";
import { fullAccessRefusal } from "../tools-foundry";

const names = mcpToolCatalog().map((t) => t.name);
/** A name that says it changes something. */
const WRITE_VERB = /^(create|update|delete|add|remove|set|upsert|publish|approve|answer|promote|comment|restore|refresh|enable|end|move|share|export|bulk|forge_import_apply|sheets_to_board_apply|pulse_scan$)/;

describe("every Foundry action is a read or a confirmed change", () => {
  it("the catalogue is the whole MCP server", () => {
    expect(names.length).toBeGreaterThan(100);
    expect(names).toEqual(expect.arrayContaining(["delete_task", "publish_update", "list_clients", "get_task"]));
  });

  it("anything whose name says it changes something is never treated as a read", () => {
    const misread = names.filter((n) => WRITE_VERB.test(n) && isReadAction(n));
    expect(misread).toEqual([]);
  });

  it("every delete and removal is a change that says it can't be undone", () => {
    const deletes = names.filter((n) => /^(delete|remove)_/.test(n));
    expect(deletes.length).toBeGreaterThan(10);
    for (const n of deletes) {
      expect(isReadAction(n)).toBe(false);
      expect(isDestructiveAction(n)).toBe(true);
    }
  });

  it("agrees with the Foundry OS assistant about what's only a read", () => {
    for (const n of READ_TOOLS) if (names.includes(n)) expect(isReadAction(n)).toBe(true);
  });

  it("publishing to the client is flagged as something the client sees", () => {
    expect(isClientVisibleAction("publish_update")).toBe(true);
    expect(isClientVisibleAction("share_document")).toBe(true);
    expect(isClientVisibleAction("list_tasks")).toBe(false);
  });
});

describe("finding an action from a few words", () => {
  const catalog = mcpToolCatalog().map((t) => ({ name: t.name, description: t.description }));
  it.each([
    ["delete a task", "delete_task"],
    ["publish the weekly update", "publish_update"],
    ["wiki page", "get_wiki_page"],
    ["run a pulse scan", "pulse_scan"],
  ])("%s → %s", (q, want) => {
    expect(findActions(catalog, q).map((t) => t.name)).toContain(want);
  });

  it("nothing for nonsense", () => {
    expect(findActions(catalog, "zzzz qqqq")).toEqual([]);
  });
});

describe("who gets in (§243)", () => {
  it("Admins and Super Admins, in the app or a DM", () => {
    expect(fullAccessRefusal({ isAdmin: true })).toBeNull();
  });

  it("not anyone else", () => {
    expect(fullAccessRefusal({ isAdmin: false })).toMatch(/Only Admins and Super Admins/);
  });

  it("not in a channel, even for an admin", () => {
    expect(fullAccessRefusal({ isAdmin: true, inChannel: true })).toMatch(/Not in a channel/);
  });

  it("a change only ever becomes a pending card, and the executor checks the role again", () => {
    const tool = readFileSync(join(process.cwd(), "src/server/dispatch/assistant/tools-foundry.ts"), "utf8");
    expect(tool).toContain("if (isReadAction(action)) {");
    expect(tool).toContain("return proposeFoundryAction(scope, ctx, action, args);");
    const exec = readFileSync(join(process.cwd(), "src/server/dispatch/assistant/actions.ts"), "utf8");
    expect(exec).toContain('if (!isAtLeast(user.role, "ADMIN")) return');
    expect(exec).toContain('action: "dispatch.foundry_action"');
  });
});
