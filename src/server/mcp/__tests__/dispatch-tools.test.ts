/**
 * The Dispatch MCP tools (§345). The gates are the web's: the assistant tools need Dispatch to be
 * available to the caller; Settings, the library, reviews and tuning are Super Admins only. And no
 * tool reads or writes a secret.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  available: true,
  draft: { vocabulary: [] as Array<{ id: string; term: string; meaning: string; aliases: string[] }>, rules: { cite: false, noGuess: false, flagOld: false, staleDays: 90, concise: false, british: false, custom: [] as string[] }, approved: [] as Array<Record<string, unknown>> },
  saved: [] as unknown[],
  audits: [] as Array<{ action: string; after?: unknown }>,
  workspaceUpdates: [] as unknown[],
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findUnique: vi.fn(async () => ({ dispatchConfig: { assistantEnabled: false, slackStatus: true } })),
      update: vi.fn(async (args: unknown) => state.workspaceUpdates.push(args)),
    },
    dispatchMessage: {
      findMany: vi.fn(async () => [
        { role: "user", content: "What's late?", createdAt: new Date() },
        { role: "assistant", content: [{ type: "text", text: "Two tasks." }], createdAt: new Date() },
      ]),
    },
    dispatchAction: { findMany: vi.fn(async () => []) },
    workspaceClient: { findFirst: vi.fn(async () => ({ slug: "wedge", name: "Big Wedge" })) },
  },
}));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async (e: { action: string; after?: unknown }) => state.audits.push(e)) }));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({
  assertAssistantAvailable: vi.fn(async () => {
    if (!state.available) throw new Error("Dispatch isn't switched on for you yet.");
  }),
}));
vi.mock("@/server/dispatch/assistant/scope", () => ({
  openScope: vi.fn(async () => ({ client: { id: "c1", slug: "wedge", name: "Big Wedge" } })),
}));
vi.mock("@/server/dispatch/assistant/loop", () => ({
  runTurn: vi.fn(async (input: { emit: Record<string, (x: unknown) => void> }) => {
    input.emit.conversation("conv1");
    input.emit.text("Two tasks ");
    input.emit.text("are late.");
    input.emit.action({ id: "a1", kind: "create_task", title: "Create a task", lines: ["Fix login"] });
    input.emit.sources([{ label: "Board" }]);
    return { conversationId: "conv1", outcome: "answered", model: "m", clientName: "Big Wedge" };
  }),
}));
vi.mock("@/server/dispatch/assistant/store", () => ({
  getOwnConversation: vi.fn(async () => ({ id: "conv1", clientId: "c1", title: "Late" })),
  listOwnConversations: vi.fn(async () => []),
  deleteOwnConversation: vi.fn(async () => undefined),
}));
vi.mock("@/server/dispatch/assistant/memory", () => ({ listMemories: vi.fn(async () => []), addMemory: vi.fn(async () => ({ saved: true })), deleteMemory: vi.fn(async () => true) }));
vi.mock("@/server/dispatch/assistant/actions", () => ({ decideAction: vi.fn(async () => ({ status: "done", message: "Done." })) }));
vi.mock("@/server/dispatch/assistant/brief", () => ({ getDispatchBrief: vi.fn(async () => ({})) }));
vi.mock("@/server/dispatch/assistant/draft", () => ({ draftTaskField: vi.fn(async () => ({ text: "x" })) }));
vi.mock("@/server/dispatch/assistant/knowledge", () => ({ knowledgeStatus: vi.fn(async () => ({})) }));
vi.mock("@/server/dispatch/library", () => ({
  addLinkToLibrary: vi.fn(async () => ({ kind: "saved", again: false, file: { id: "f1", title: "Pricing", sourceUrl: "https://x", audience: "admins", client: null, status: "ready" } })),
  deleteLibraryFiles: vi.fn(async () => 1),
  getLibraryRow: vi.fn(async () => ({ id: "f1", title: "Pricing", audience: "admins", client: null, priority: "normal", group: null, sourceUrl: null })),
  libraryPreview: vi.fn(async () => ({ text: "", total: 0 })),
  listLibrary: vi.fn(async () => ({ files: [] })),
  refreshLink: vi.fn(async () => "same"),
  rereadLibraryFile: vi.fn(async () => ({})),
  updateLibraryFile: vi.fn(async () => ({ id: "f1", title: "Pricing", audience: "everyone", client: null, priority: "pin", group: null })),
}));
vi.mock("@/server/dispatch/settings-view", () => ({ dispatchSettingsView: vi.fn(async () => ({ assistantEnabled: true })) }));
vi.mock("@/server/dispatch/tuning", () => ({
  getRating: vi.fn(async () => ({ status: "open", cause: null })),
  listRatings: vi.fn(async () => []),
  rateAnswer: vi.fn(async () => ({ id: "r", rating: "up", turn: 0 })),
  reviewRating: vi.fn(async () => ({ status: "resolved", cause: "outdated" })),
}));
vi.mock("@/server/dispatch/tuning-config", () => ({
  draftTuning: vi.fn(async () => structuredClone(state.draft)),
  saveDraft: vi.fn(async (_w: string, config: typeof state.draft) => {
    state.saved.push(config);
    state.draft = config;
  }),
  tuningState: vi.fn(async () => ({ draft: state.draft, changes: { total: 1 } })),
  publishDraft: vi.fn(async () => ({ version: 4 })),
  discardDraft: vi.fn(async () => ({})),
  restoreVersion: vi.fn(async () => ({})),
  listTests: vi.fn(async () => []),
  createTest: vi.fn(async () => ({})),
  updateTest: vi.fn(async () => ({})),
  deleteTest: vi.fn(async () => true),
  runTest: vi.fn(async () => ({})),
}));

import { buildDispatchTools } from "@/server/mcp/dispatch-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const textResult = (payload: unknown, summary?: string) => ({ content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }] });
const resolveClient = vi.fn(async () => ({ id: "c1", slug: "wedge", name: "Big Wedge" }));
const tools = buildDispatchTools({ resolveClient, textResult });
const tool = (name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u1", email: "dan@gitwork.co.uk", name: "Dan", avatarUrl: null, role: "SUPER_ADMIN",
  permissions: [], workspaceId: "w", membershipId: "m", ...over,
});
const admin = () => user({ role: "ADMIN", permissions: ["clients", "dispatch.use"] });

const ASSISTANT: Array<[string, Record<string, unknown>]> = [
  ["ask_dispatch", { question: "What's late?", client: "wedge" }],
  ["decide_dispatch_action", { actionId: "a1", decision: "confirm" }],
  ["list_dispatch_conversations", {}],
  ["get_dispatch_conversation", { conversationId: "conv1" }],
  ["rate_dispatch_answer", { conversationId: "conv1", turn: 0, rating: "up" }],
  ["list_dispatch_memories", {}],
  ["remember_for_dispatch", { text: "I look after Pollen." }],
  ["forget_dispatch_memory", { id: "m1" }],
  ["get_dispatch_brief", { client: "wedge" }],
];

const SUPER: Array<[string, Record<string, unknown>]> = [
  ["get_dispatch_settings", {}],
  ["update_dispatch_settings", { assistantEnabled: true }],
  ["get_dispatch_knowledge", {}],
  ["list_dispatch_library", {}],
  ["get_dispatch_library_file", { id: "f1" }],
  ["add_dispatch_library_link", { url: "https://x.example" }],
  ["update_dispatch_library_file", { id: "f1", priority: "pin" }],
  ["refresh_dispatch_library_file", { id: "f1" }],
  ["delete_dispatch_library_files", { ids: ["f1"] }],
  ["list_dispatch_reviews", {}],
  ["get_dispatch_review", { id: "r1" }],
  ["review_dispatch_answer", { id: "r1", status: "resolved" }],
  ["get_dispatch_tuning", {}],
  ["set_dispatch_vocabulary", { terms: [{ term: "SOW", meaning: "Statement of work" }] }],
  ["remove_dispatch_vocabulary", { terms: ["SOW"] }],
  ["set_dispatch_answer_rules", { cite: true }],
  ["set_dispatch_approved_answer", { question: "Payment terms?", answer: "30 days." }],
  ["remove_dispatch_approved_answer", { id: "x" }],
  ["publish_dispatch_tuning", {}],
  ["discard_dispatch_tuning", {}],
  ["restore_dispatch_tuning", { version: 1 }],
  ["list_dispatch_tests", {}],
  ["create_dispatch_test", { question: "Who leads Pollen?" }],
  ["update_dispatch_test", { id: "t1", question: "Who leads Pollen now?" }],
  ["delete_dispatch_test", { id: "t1" }],
  ["run_dispatch_test", { id: "t1" }],
];

beforeEach(() => {
  state.available = true;
  state.draft = { vocabulary: [], rules: { cite: false, noGuess: false, flagOld: false, staleDays: 90, concise: false, british: false, custom: [] }, approved: [] };
  state.saved = [];
  state.audits = [];
  state.workspaceUpdates = [];
});

describe("every Dispatch tool is gated", () => {
  it("the tests cover every tool", () => {
    const covered = new Set([...ASSISTANT, ...SUPER].map(([n]) => n));
    const extra = ["delete_dispatch_conversation", "draft_task_with_dispatch"];
    expect(tools.map((t) => t.name).filter((n) => !covered.has(n) && !extra.includes(n))).toEqual([]);
  });

  it.each(ASSISTANT)("%s refuses when Dispatch isn't available to the caller", async (name, args) => {
    state.available = false;
    await expect(tool(name).handler(admin(), args)).rejects.toThrow(/switched on/);
  });

  it.each(ASSISTANT)("%s works for an Admin Dispatch is on for", async (name, args) => {
    await expect(tool(name).handler(admin(), args)).resolves.toBeTruthy();
  });

  it.each(SUPER)("%s is Super Admins only", async (name, args) => {
    await expect(tool(name).handler(admin(), args)).rejects.toThrow();
    expect(state.saved).toEqual([]);
    expect(state.workspaceUpdates).toEqual([]);
    expect(state.audits).toEqual([]);
  });

  it.each(SUPER)("%s works for a Super Admin", async (name, args) => {
    const draft = name === "remove_dispatch_approved_answer";
    if (draft) state.draft.approved = [{ id: "x", question: "q", answer: "a", clientId: null }];
    await expect(tool(name).handler(user(), args)).resolves.toBeTruthy();
  });
});

describe("ask_dispatch", () => {
  it("returns the whole answer, its sources and what it proposes", async () => {
    const out = (await tool("ask_dispatch").handler(admin(), { question: "What's late?", client: "wedge" })).content[0].text;
    expect(out).toContain('"answer":"Two tasks are late."');
    expect(out).toContain('"conversationId":"conv1"');
    expect(out).toContain('"id":"a1"');
    expect(out).toContain("decide_dispatch_action");
  });

  it("a new chat needs a client", async () => {
    await expect(tool("ask_dispatch").handler(admin(), { question: "Hi" })).rejects.toThrow(/Name a client/);
  });
});

describe("get_dispatch_conversation", () => {
  it("numbers the questions as the turns rate_dispatch_answer takes", async () => {
    const out = (await tool("get_dispatch_conversation").handler(admin(), { conversationId: "conv1" })).content[0].text;
    expect(out).toContain('"type":"question","text":"What\'s late?"');
    expect(out).toMatch(/"type":"answer","text":"Two tasks\.","at":"[^"]+","turn":0/);
  });
});

describe("settings never touch a secret", () => {
  it("refuses a Figma token or Anthropic key", async () => {
    await expect(tool("update_dispatch_settings").handler(user(), { figmaToken: "figd_xxxxxxxxxx" })).rejects.toThrow();
    await expect(tool("update_dispatch_settings").handler(user(), { anthropicAdminKey: "sk-ant-admin-xxxxxxxxxxxx" })).rejects.toThrow();
    expect(state.workspaceUpdates).toEqual([]);
  });

  it("keeps the rest of the config and audits the change", async () => {
    await tool("update_dispatch_settings").handler(user(), { assistantEnabled: true, budgetUsd: 300 });
    expect(state.workspaceUpdates[0]).toMatchObject({ data: { dispatchConfig: { assistantEnabled: true, budgetUsd: 300, slackStatus: true } } });
    expect(state.audits).toEqual([expect.objectContaining({ action: "settings.dispatch.updated", after: { assistantEnabled: true, budgetUsd: 300 } })]);
  });
});

describe("tuning edits the draft", () => {
  it("a term is added with an id, and the same term again replaces it", async () => {
    await tool("set_dispatch_vocabulary").handler(user(), { terms: [{ term: "SOW", meaning: "Statement of work" }] });
    const id = state.draft.vocabulary[0]!.id;
    expect(id).toMatch(/^[a-f0-9]{16}$/);
    await tool("set_dispatch_vocabulary").handler(user(), { terms: [{ term: "sow", meaning: "Scope of work", aliases: ["scope"] }] });
    expect(state.draft.vocabulary).toEqual([{ id, term: "sow", meaning: "Scope of work", aliases: ["scope"] }]);
  });

  it("answer rules change only what's passed", async () => {
    await tool("set_dispatch_answer_rules").handler(user(), { cite: true, staleDays: 30 });
    expect(state.draft.rules).toMatchObject({ cite: true, staleDays: 30, british: false });
  });

  it("publishing is audited with its version", async () => {
    await tool("publish_dispatch_tuning").handler(user(), { note: "New terms" });
    expect(state.audits).toEqual([expect.objectContaining({ action: "dispatch.tuning_publish", after: { version: 4, note: "New terms" } })]);
  });
});
