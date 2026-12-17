import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Only the static tool list is read here; the access checks it calls at run time aren't.
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
import {
  DRAFT_SYSTEM_PROMPT,
  DRAFT_TOOL_NAMES,
  NOT_ENOUGH_MARKER,
  draftBrief,
  parseDraftReply,
  type DraftTaskContext,
} from "@/lib/dispatch/draft";
import { DISPATCH_TOOLS, toolDefinitionsNamed } from "../tools";

const base: DraftTaskContext = {
  field: "description",
  clientName: "Big Wedge",
  title: "Handicap Calculation (Official)",
  status: "Backlog",
  isProductCard: false,
  sources: { repos: [], drive: false },
};

describe("Draft with Dispatch: what the model may do", () => {
  it("only gets read-only lookups that exist", () => {
    const names = DISPATCH_TOOLS.map((t) => t.name);
    for (const n of DRAFT_TOOL_NAMES) expect(names).toContain(n);
    expect(DRAFT_TOOL_NAMES.some((n) => n.startsWith("propose_"))).toBe(false);
    for (const n of ["switch_client", "foundry", "slack_search", "gmail_read", "remember", "my_calendar"]) {
      expect(DRAFT_TOOL_NAMES as readonly string[]).not.toContain(n);
    }
  });

  it("sends the subset in a fixed order, so the cached prefix doesn't move", () => {
    const a = toolDefinitionsNamed(DRAFT_TOOL_NAMES).map((t) => t.name);
    const b = toolDefinitionsNamed([...DRAFT_TOOL_NAMES].reverse()).map((t) => t.name);
    expect(a).toEqual(b);
    expect(a).toHaveLength(DRAFT_TOOL_NAMES.length);
  });

  it("keeps the system prompt free of anything per task or person", () => {
    expect(DRAFT_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(DRAFT_SYSTEM_PROMPT).not.toContain("Big Wedge");
    const src = readFileSync(join(process.cwd(), "src/server/dispatch/assistant/draft.ts"), "utf8");
    expect(src).toContain('system: [{ type: "text", text: DRAFT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]');
    // The cheap model of whichever provider answers (§397), thinking off.
    expect(src).toContain("ASSISTANT_MODELS[chosen.provider].everyday");
    expect(src).toContain("thinking: false");
  });

  it("tells the model it may say there's nothing to go on", () => {
    expect(DRAFT_SYSTEM_PROMPT).toContain(NOT_ENOUGH_MARKER);
  });
});

describe("draftBrief", () => {
  it("names the field, the task and what can be looked in", () => {
    const b = draftBrief({ ...base, sources: { repos: ["bigwedge/app"], drive: true } });
    expect(b).toContain("Write the description");
    expect(b).toContain("Handicap Calculation (Official)");
    expect(b).toContain("bigwedge/app");
    expect(b).toContain("Google Drive");
  });

  it("says plainly when nothing is linked", () => {
    expect(draftBrief(base)).toContain("no repository, Drive folder or source of truth linked");
  });

  it("carries the card, the parent, the other field and the developer's own notes", () => {
    const b = draftBrief({
      ...base,
      field: "acceptanceCriteria",
      card: { title: "Handicap Options", description: "Let golfers pick official or casual." },
      parent: { title: "Handicaps" },
      otherField: "Use the WHS formula.",
      hint: "must round to 1dp",
    });
    expect(b).toContain("Write the acceptance criteria");
    expect(b).toContain("Handicap Options");
    expect(b).toContain("Let golfers pick official or casual.");
    expect(b).toContain("Parent task: Handicaps");
    expect(b).toContain("description already says:\nUse the WHS formula.");
    expect(b).toContain("must round to 1dp");
  });

  it("clips long text so one huge note can't blow the budget", () => {
    const b = draftBrief({ ...base, hint: "x".repeat(10_000) });
    expect(b.length).toBeLessThan(3_000);
  });
});

describe("parseDraftReply", () => {
  it("reads a draft and tidies the wrapping", () => {
    expect(parseDraftReply("```markdown\nAdd the official handicap calculation.\n```")).toEqual({
      kind: "draft",
      text: "Add the official handicap calculation.",
    });
    expect(parseDraftReply("## Description\n\nAdd the official handicap — per WHS.")).toEqual({
      kind: "draft",
      text: "Add the official handicap, per WHS.",
    });
  });

  it("reads 'nothing to go on' as a note, not a draft", () => {
    const r = parseDraftReply(`${NOT_ENOUGH_MARKER} Only a title, and nothing in the project mentions handicaps.`);
    expect(r).toEqual({ kind: "not_enough", reason: "Only a title, and nothing in the project mentions handicaps." });
  });

  it("treats an empty or tiny reply as nothing to go on", () => {
    expect(parseDraftReply("").kind).toBe("not_enough");
    expect(parseDraftReply("ok").kind).toBe("not_enough");
  });
});
