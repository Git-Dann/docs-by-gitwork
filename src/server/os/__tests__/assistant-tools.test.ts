/**
 * The Foundry OS assistant reaches the whole wiki (§242): every tool from the wiki modules is
 * offered, every one that changes something waits for the person's approval on the phone, and the
 * approval line says what will run.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { READ_TOOLS, WRITE_TOOLS, describeWrite, toolList } from "@/server/os/assistant";
import { mcpToolByName } from "@/server/mcp/handler";

const WIKI_MODULES = ["request-tools.ts", "resource-update-tools.ts", "wiki-content-tools.ts", "planning-tools.ts", "delivery-kit-tools.ts"];
const wikiTools = WIKI_MODULES.flatMap((f) =>
  [...readFileSync(join(process.cwd(), "src/server/mcp", f), "utf8").matchAll(/^ {6}name: "([a-z_]+)",$/gm)].map((m) => m[1]),
);
const reads: readonly string[] = READ_TOOLS;
const writes: readonly string[] = WRITE_TOOLS;
/** A name that says it changes something. */
const WRITE_VERB = /^(create|update|delete|add|remove|set|upsert|publish|approve|answer|promote|comment|restore|refresh)_/;

describe("the OS assistant's Foundry tools", () => {
  it("finds the wiki tools at all", () => {
    expect(wikiTools.length).toBeGreaterThan(50);
    expect(readdirSync(join(process.cwd(), "src/server/mcp"))).toEqual(expect.arrayContaining(WIKI_MODULES));
  });

  it("offers every wiki tool, each in exactly one list", () => {
    for (const name of wikiTools) {
      expect(Number(reads.includes(name)) + Number(writes.includes(name)), name).toBe(1);
    }
  });

  it("every tool that changes something needs approval", () => {
    const unguarded = reads.filter((n) => WRITE_VERB.test(n));
    expect(unguarded, `read without approval: ${unguarded.join(", ")}`).toEqual([]);
  });

  it("names only tools the MCP registry has", () => {
    const missing = [...reads, ...writes].filter((n) => !mcpToolByName(n));
    expect(missing).toEqual([]);
  });

  it("searches what Foundry knows with Dispatch's search, and remembers and forgets with Dispatch's memory (§375)", () => {
    expect(reads).toContain("search_knowledge");
    const chatTools = toolList(true).map((t) => t.name);
    expect(chatTools).toEqual(expect.arrayContaining(["search_knowledge", "remember", "forget"]));
    // The morning briefing changes nothing: it may search, but not forget.
    const briefing = toolList(false).map((t) => t.name);
    expect(briefing).toContain("search_knowledge");
    expect(briefing).not.toContain("forget");
    expect(briefing.filter((n) => writes.includes(n))).toEqual([]);
  });

  it("the approval line names the tool, the client and the thing", () => {
    expect(describeWrite("publish_update", { client: "Wedge", subject: "Week of 7 Dec", body: "…" })).toBe(
      'Publish update · Wedge · "Week of 7 Dec"',
    );
    expect(describeWrite("update_request", { client: "wedge", request: "Handicap stats aren't in sync", release: "v2.0.5" })).toBe(
      'Update request · wedge · "Handicap stats aren\'t in sync"',
    );
    expect(describeWrite("comment_request", { client: "wedge", request: "r1", body: "On it" })).toBe(
      'Comment request · wedge · "r1": "On it"',
    );
    expect(describeWrite("create_task", { title: "Ship it" })).toBe('Create task "Ship it"');
  });
});
