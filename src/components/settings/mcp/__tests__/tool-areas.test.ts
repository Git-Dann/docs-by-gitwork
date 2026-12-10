/**
 * The MCP tools catalogue on Settings → MCP is grouped by area and shows plain names, both derived
 * from each tool's name (tool-areas.ts). These hold the derivation to the real list, read from the
 * catalogue's source the same way `src/server/mcp/__tests__/tool-catalog-parity.test.ts` does.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_AREAS, areaOf, splitBlurb, toolTitle } from "../tool-areas";

const src = readFileSync(join(process.cwd(), "src/components/settings/mcp-tools-catalog.tsx"), "utf8");
const names = [...src.matchAll(/^ {4}name: "([a-z_]+)",$/gm)].map((m) => m[1]);

describe("MCP tool areas", () => {
  it("reads the catalogue at all", () => {
    expect(names.length).toBeGreaterThan(100);
  });

  it("every tool lands in exactly one area, none in Other", () => {
    const stray = names.filter((n) => areaOf(n).id === "other");
    expect(stray, `no area for: ${stray.join(", ")}`).toEqual([]);
    const ambiguous = names.filter((n) => TOOL_AREAS.filter((a) => a.match.test(n)).length !== 1);
    expect(ambiguous, `more than one area matches: ${ambiguous.join(", ")}`).toEqual([]);
  });

  it("no area is empty", () => {
    const empty = TOOL_AREAS.filter((a) => !names.some((n) => areaOf(n).id === a.id));
    expect(empty.map((a) => a.label)).toEqual([]);
  });

  it("sorts the obvious ones where a person would look", () => {
    expect(areaOf("list_clients").label).toBe("Clients and team");
    expect(areaOf("create_task").label).toBe("Tasks and Timeline");
    expect(areaOf("list_course_requests").label).toBe("Course requests and golf data");
    expect(areaOf("list_signature_requests").label).toBe("Docs");
    expect(areaOf("get_request").label).toBe("Requests");
  });
});

describe("plain tool names", () => {
  it("reads as words, not an identifier", () => {
    expect(toolTitle("list_clients")).toBe("List clients");
    expect(toolTitle("update_task")).toBe("Edit task");
    expect(toolTitle("upsert_wiki_page")).toBe("Add or edit wiki page");
    expect(toolTitle("get_launchpad")).toBe("Read Launchpad");
    expect(toolTitle("whoami")).toBe("Who am I");
  });

  it("no name shows an underscore", () => {
    expect(names.map(toolTitle).filter((t) => t.includes("_"))).toEqual([]);
  });
});

describe("splitBlurb", () => {
  it("keeps 'e.g.' inside the first sentence", () => {
    expect(splitBlurb("Make a variant (e.g. one venue's code) as a copy. A locked module refuses it.")).toEqual({
      lead: "Make a variant (e.g. one venue's code) as a copy.",
      rest: "A locked module refuses it.",
    });
  });

  it("returns the whole blurb when it's one sentence", () => {
    expect(splitBlurb("List tasks.")).toEqual({ lead: "List tasks.", rest: "" });
  });
});
