/**
 * Dispatch's knowledge sources (§244): every tool belongs to exactly one source, a switched-off
 * source's tools refuse and say why, and the whole-Drive and every-channel Slack tools are for
 * Admins and Super Admins only, never in a channel.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../scope", () => ({ assertStillAllowed: vi.fn(async () => undefined), openScope: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { dispatchSourceUse: { create: vi.fn(async () => ({})) } } }));

import { DISPATCH_TOOLS, runTool } from "../tools";
import { KNOWLEDGE_SOURCES, disabledSources, sourceOfTool } from "@/lib/dispatch/sources";
import { cleanChannelName, driveFullTextQuery, matchesQuery, slackMessageLink } from "@/lib/dispatch/wide-search";

const scope = (over: Record<string, unknown> = {}) =>
  ({
    user: { id: "u1", workspaceId: "w1", role: "DEVELOPER", name: "Nasir" },
    client: { id: "c1", name: "Wedge", slug: "wedge" },
    surface: "web",
    canSeeMoney: false,
    isAdmin: false,
    documentTypes: [],
    ...over,
  }) as never;
const ctx = (disabled: string[] = []) => ({ conversationId: "conv1", imagesLeft: 3, disabledSources: disabled });

describe("every tool has a source (§244)", () => {
  it("each Dispatch tool is listed under exactly one source", () => {
    const listed = KNOWLEDGE_SOURCES.flatMap((s) => s.tools);
    expect(new Set(listed).size).toBe(listed.length);
    for (const t of DISPATCH_TOOLS) expect(listed, `${t.name} has no source`).toContain(t.name);
  });

  it("Foundry can't be switched off; unknown ids are dropped", () => {
    expect(disabledSources(["drive", "foundry", "nope", "drive", 7])).toEqual(["drive"]);
    expect(sourceOfTool("drive_search")).toBe("drive");
    expect(sourceOfTool("foundry")).toBe("foundry");
  });
});

describe("a switched-off source", () => {
  it("its tools refuse and say a Super Admin can switch it back on", async () => {
    const out = await runTool(scope({ isAdmin: true }), "slack_search", { query: "release" }, ctx(["slack"]));
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/Slack is switched off for Dispatch/);
  });
});

describe("all of Drive and every Slack channel are for full access only", () => {
  it.each(["drive_search", "slack_search", "slack_channel"])("%s refuses a developer", async (name) => {
    const out = await runTool(scope(), name, name === "slack_channel" ? {} : { query: "wedge" }, ctx());
    expect(out.text).toMatch(/Only Admins and Super Admins/);
  });

  it("and refuses in a channel, even for an admin", async () => {
    const out = await runTool(scope({ isAdmin: true, inChannel: true }), "drive_search", { query: "wedge" }, ctx());
    expect(out.text).toMatch(/Not in a channel/);
  });
});

describe("search helpers", () => {
  it("a Slack message matches when every word is in it, any order or case", () => {
    expect(matchesQuery("The Wedge release is on Friday", "wedge friday")).toBe(true);
    expect(matchesQuery("The Wedge release is on Friday", "wedge monday")).toBe(false);
    expect(matchesQuery("anything", "a")).toBe(false);
  });

  it("links to one message", () => {
    expect(slackMessageLink("C123", "1700000000.123456")).toBe("https://slack.com/archives/C123/p1700000000123456");
  });

  it("Drive's query escapes quotes so a search can't break out of it", () => {
    expect(driveFullTextQuery("dan's notes")).toBe("fullText contains 'dan\\'s notes' and trashed = false");
  });

  it("channel names", () => {
    expect(cleanChannelName(" #Client-Wedge-Internal ")).toBe("client-wedge-internal");
  });
});
