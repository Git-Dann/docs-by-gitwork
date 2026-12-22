// @vitest-environment node
/**
 * CRM sync watermark (§430):
 *  - a judgement skipped for a passing reason (no AI access this run) holds the watermark, and
 *    the next run judges the messages it missed even though they are already stored;
 *  - a Slack read cut off at its page (has_more) holds the watermark;
 *  - a clean run advances it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  lastSyncedAt: null as Date | null,
  stored: [] as { source: string; externalId: string }[],
  updates: [] as Record<string, unknown>[],
  slackMessages: [] as { type: string; text: string; ts: string }[],
  hasMore: false,
  judged: [] as string[][],
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async () => ({
        id: "lead",
        workspaceId: "ws",
        name: "Lead",
        status: "LEAD",
        website: null,
        primaryContactEmail: null,
        crmEmailDomains: ["lead.test"],
        crmAutoEnabled: true,
        crmLastSyncedAt: s.lastSyncedAt,
        slackInternalChannelId: "C1",
        slackChannelId: null,
        leadStage: "NEW",
        leadStagePinned: false,
        leadStageChangedAt: null,
        leadOwnerId: null,
      })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if ("crmLastSyncedAt" in data || "crmLastSyncError" in data) s.updates.push(data);
        return {};
      }),
    },
    workspace: { findUnique: vi.fn(async () => ({})) },
    workspaceMember: { findMany: vi.fn(async () => []) },
    meeting: { findMany: vi.fn(async () => []) },
    document: { findMany: vi.fn(async () => []) },
    clientTouchpoint: {
      findMany: vi.fn(async ({ where }: { where: { externalId?: { in: string[] } } }) =>
        where.externalId ? s.stored.filter((r) => where.externalId!.in.includes(r.externalId)) : [],
      ),
      createMany: vi.fn(async ({ data }: { data: { source: string; externalId: string }[] }) => {
        s.stored.push(...data.map((d) => ({ source: d.source, externalId: d.externalId })));
        return { count: data.length };
      }),
      create: vi.fn(async () => ({})),
      findFirst: vi.fn(async () => null),
    },
    leadAction: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null), create: vi.fn() },
  },
}));
vi.mock("@/server/google-auth", () => ({ GOOGLE_CONNECTION_SELECT: {}, googleAuthFromRow: vi.fn() }));
vi.mock("@/server/workspaces/home", () => ({ isGitworkWorkspace: vi.fn(async () => false) }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: () => "xoxb-test" }));
vi.mock("@/server/meetings", () => ({ deriveClientDomains: () => [] }));
vi.mock("@/server/ai-budget-gate", () => ({ isAiBudgetStopped: () => false }));
vi.mock("@/server/ai-cache", () => ({
  hashInputs: (x: unknown) => JSON.stringify(x),
  cachedOrCompute: async ({ compute }: { compute: () => Promise<{ response: unknown }> }) => {
    const out = await compute();
    return { response: out.response };
  },
}));
vi.mock("@/server/ai-provider", () => ({
  resolveAiConfig: () => ({ provider: "ANTHROPIC", apiKey: "k", model: "m" }),
  parseJsonObject: (t: string) => JSON.parse(t),
  completeText: vi.fn(async ({ user }: { user: string }) => {
    s.judged.push((JSON.parse(user) as { messages: { id: string }[] }).messages.map((m) => m.id));
    return JSON.stringify({ suggestions: [], actions: [] });
  }),
}));

import { syncLeadCrm } from "../sync";

beforeEach(() => {
  s.lastSyncedAt = new Date(Date.now() - 3 * 86_400_000);
  s.stored = [];
  s.updates = [];
  s.judged = [];
  s.hasMore = false;
  const ts = (Date.now() / 1000 - 3600).toFixed(6);
  s.slackMessages = [{ type: "message", text: "They said yes to the quote", ts }];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ json: async () => ({ ok: true, messages: s.slackMessages, has_more: s.hasMore }) })),
  );
});

describe("syncLeadCrm watermark", () => {
  it("a clean run advances the watermark", async () => {
    await syncLeadCrm("lead", { canComputeAi: true });
    expect(s.judged).toHaveLength(1);
    expect(s.updates.at(-1)).toHaveProperty("crmLastSyncedAt");
  });

  it("a skipped judgement holds the watermark, and the next run judges what it missed", async () => {
    const first = await syncLeadCrm("lead", { canComputeAi: false });
    expect(first.suggestionsSkipped).toMatch(/next scheduled run/);
    expect(s.stored).toHaveLength(1);
    expect(s.updates.at(-1)).not.toHaveProperty("crmLastSyncedAt");

    // Second run: the message is already stored (not fresh), but it is newer than the held
    // watermark, so it is judged.
    await syncLeadCrm("lead", { canComputeAi: true });
    expect(s.judged).toHaveLength(1);
    expect(s.judged[0][0]).toMatch(/^C1:/);
    expect(s.updates.at(-1)).toHaveProperty("crmLastSyncedAt");
  });

  it("a Slack read cut off at its page holds the watermark", async () => {
    s.hasMore = true;
    await syncLeadCrm("lead", { canComputeAi: true });
    expect(s.updates.at(-1)).not.toHaveProperty("crmLastSyncedAt");
  });
});
