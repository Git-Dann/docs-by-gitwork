import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mcpToolUse } from "@/server/mcp/tool-modules";

/**
 * Every way into Foundry asks the workspace gate first (§368), and every way a person becomes
 * an active member asks the seat limit first.
 *
 * The gate used to cover the browser only: a lapsed business was read-only on the web and
 * carried on as normal through the MCP, Slack, Dispatch and the Pulse agent route, and a
 * business had no way to be suspended at all. These are source checks, so a refactor that
 * drops one of the calls fails here rather than quietly reopening the side door. The behaviour
 * itself is tested against a real database in tests/isolation/workspace-gate.test.ts.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

/** The body of `name` in `source`: from its declaration to the next top-level declaration. */
function body(source: string, name: string): string {
  const start = source.search(new RegExp(`(export )?(async )?function ${name}\\b`));
  if (start < 0) throw new Error(`function ${name} not found`);
  const rest = source.slice(start + 1);
  const next = rest.search(/\n(export |async function |function |const [A-Z_]+ =)/);
  return next < 0 ? rest : rest.slice(0, next);
}

const ENTRY_POINTS: { what: string; file: string; fn: string; call: RegExp }[] = [
  {
    what: "browser, iOS and workspace API keys",
    file: "src/server/auth/effective-user.ts",
    fn: "requireAuthedUser",
    call: /assertRequestUsable\(/,
  },
  { what: "the MCP, every request", file: "src/app/api/mcp/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "the MCP, every tool call", file: "src/server/mcp/handler.ts", fn: "handleToolCall", call: /assertWorkspaceUsable\(/ },
  { what: "Slack events", file: "src/server/slack/events.ts", fn: "handleSlackEvent", call: /workspaceRefusal\(/ },
  { what: "Slack slash commands", file: "src/app/api/webhooks/slack/commands/route.ts", fn: "POST", call: /workspaceRefusal\(/ },
  { what: "Slack interactivity", file: "src/app/api/webhooks/slack/interactions/route.ts", fn: "POST", call: /workspaceRefusal\(/ },
  { what: "Dispatch, every turn", file: "src/server/dispatch/assistant/loop.ts", fn: "runTurn", call: /workspaceRefusal\(/ },
  { what: "Dispatch, drafting a task", file: "src/server/dispatch/assistant/draft.ts", fn: "draftTaskField", call: /workspaceRefusal\(/ },
  { what: "the Pulse agent route", file: "src/app/api/agents/pulse-scan/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "the Foundry OS phone", file: "src/server/os/http.ts", fn: "withOsActor", call: /assertRequestUsable\(/ },
  {
    what: "a client's invoices, by wiki link",
    file: "src/server/wiki-invoices.ts",
    fn: "resolveTokenInvoicesAccess",
    call: /assertWorkspaceUsable\(/,
  },
  // §430: public token links that write. A suspended business takes nothing in through them.
  { what: "accepting a shared document", file: "src/app/api/docs/[token]/accept/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "commenting on a shared document", file: "src/app/api/docs/[token]/comments/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "opening a shared document", file: "src/app/api/docs/[token]/view/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "signing", file: "src/app/api/sign/[token]/sign/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "declining to sign", file: "src/app/api/sign/[token]/decline/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "opening a signing link", file: "src/app/api/sign/[token]/view/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
  { what: "work an automation sends", file: "src/server/integrations/push.ts", fn: "connectionForPush", call: /assertWorkspaceUsable\(/ },
  { what: "a client's tool saying something changed", file: "src/server/integrations/hooks.ts", fn: "receiveHook", call: /workspaceRefusal\(/ },
  { what: "the Care inbound webhook", file: "src/app/api/support/webhook/[token]/route.ts", fn: "POST", call: /assertWorkspaceUsable\(/ },
];

describe("every entry point calls the workspace gate", () => {
  for (const e of ENTRY_POINTS) {
    it(`${e.what} (${e.file} ${e.fn})`, () => {
      expect(body(read(e.file), e.fn)).toMatch(e.call);
    });
  }

  it("the Pulse agent route scans as the caller's business, not Gitwork's", () => {
    const route = read("src/app/api/agents/pulse-scan/route.ts");
    expect(route).toMatch(/requestWorkspaceId\(/);
    expect(route).toMatch(/withWorkspaceGithub\(workspaceId/);
    expect(route).toMatch(/loadCheckPolicy\(workspaceId\)/);
    expect(route).not.toMatch(/ensureBaseRecords\(/);
  });
});

describe("scheduled work skips a suspended business", () => {
  it("forEachWorkspace", () => {
    expect(read("src/server/workspaces/for-each.ts")).toMatch(/suspendedAt/);
  });

  it("the job queue never claims a suspended business's job", () => {
    expect(body(read("src/server/jobs/runner.ts"), "claimNext")).toMatch(/workspace: ACTIVE_WORKSPACE/);
  });

  for (const file of [
    "src/app/api/cron/curator/route.ts",
    "src/app/api/cron/foreman/route.ts",
    "src/server/pulse-agents/monitor.ts",
    "src/server/wiki-monitors.ts",
    "src/server/integrations/sync.ts",
    "src/server/crm/service.ts",
    "src/server/ai-answers.ts",
    "src/server/hr/digest.ts",
    "src/server/availability-digest.ts",
    "src/server/dispatch/library.ts",
  ]) {
    it(file, () => {
      expect(read(file)).toMatch(/ACTIVE_WORKSPACE/);
    });
  }
});

describe("MCP tools: reads stay open to a lapsed business, everything else is a write", () => {
  it("classifies reads", () => {
    for (const name of ["whoami", "list_tasks", "get_client", "read_press_text", "find_meetings", "pulse_scan_result"]) {
      expect(mcpToolUse(name)).toBe("read");
    }
  });

  it("classifies writes, and a tool nobody has decided on yet", () => {
    for (const name of ["create_task", "update_task", "pulse_scan", "ask_dispatch", "delete_document", "a_tool_added_tomorrow"]) {
      expect(mcpToolUse(name)).toBe("write");
    }
  });
});

const SEAT_CHECKS: { what: string; file: string; fn: string }[] = [
  { what: "creating an invite", file: "src/server/team.ts", fn: "createInvite" },
  { what: "accepting an invite, signed in", file: "src/server/team.ts", fn: "acceptInvite" },
  { what: "accepting an invite with a new password", file: "src/server/team.ts", fn: "acceptInviteWithPassword" },
  { what: "restoring an archived member", file: "src/server/team.ts", fn: "restoreMember" },
  { what: "reinstating a removed member", file: "src/server/team.ts", fn: "reinstateMemberByEmail" },
  { what: "a business Google sign-in", file: "src/server/auth/business-google.ts", fn: "provisionBusinessGoogleUser" },
  { what: "Settings → People's direct add", file: "src/app/api/team/route.ts", fn: "POST" },
];

describe("every path that adds an active member checks the seat limit", () => {
  for (const s of SEAT_CHECKS) {
    it(`${s.what} (${s.file} ${s.fn})`, () => {
      expect(body(read(s.file), s.fn)).toMatch(/(assertSeatAvailable|seatRefusal)\(/);
    });
  }

  it("Settings → Billing and the Stripe seat sync count seats the same way the limit does", () => {
    const billing = read("src/server/billing/workspace-billing.ts");
    expect(billing).toMatch(/countActiveSeats\(/);
    expect(billing).not.toMatch(/workspaceMember\.count\(/);
  });
});
