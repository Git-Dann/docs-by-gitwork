/**
 * The MCP's Pulse tools, scoped like the REST routes (§430), and errors that never carry Prisma's
 * message to the caller.
 *
 * Pinned: list_pulse_scans with no client scopes a viewer without every client to their own
 * clients' scans and the ones they ran, as GET /api/pulse/scans does; pulse_scan_result reads a
 * scan they may not see as not found, as GET /api/pulse/scans/[scanId] does; a scan still running
 * is reported as running, not as FAILED with a score of 0; a database error reaches the caller as
 * a generic line.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  listParams: undefined as unknown,
  visible: true,
  scan: null as null | Record<string, unknown>,
  listError: null as null | Error,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: { pulseScan: { findFirst: async () => null } } }));
vi.mock("@/server/pulse-signoff", () => ({ getSignOffs: vi.fn(async () => []) }));
vi.mock("@/server/pulse-findings", async (orig) => ({
  ...(await orig<typeof import("@/server/pulse-findings")>()),
  getFindingStates: vi.fn(async () => ({ targetKey: "k", clientId: null, states: [], tasks: [] })),
}));

vi.mock("@/server/tasks", async (orig) => ({
  ...(await orig<typeof import("@/server/tasks")>()),
  assignedClientIds: vi.fn(async () => ["client-mine"]),
}));

vi.mock("@/server/pulse", async (orig) => ({
  ...(await orig<typeof import("@/server/pulse")>()),
  listPulseScans: vi.fn(async (_ws: string, params: unknown) => {
    if (store.listError) throw store.listError;
    store.listParams = params;
    return [];
  }),
  getPulseScan: vi.fn(async () => store.scan),
  canViewPulseScan: vi.fn(async () => store.visible),
}));

vi.mock("@/server/mcp/tool-modules", async (orig) => ({
  ...(await orig<typeof import("@/server/mcp/tool-modules")>()),
  mcpWorkspaceModules: vi.fn(async () => null),
  mcpToolAllowed: vi.fn(() => true),
}));
vi.mock("@/server/workspaces/gate", async (orig) => ({
  ...(await orig<typeof import("@/server/workspaces/gate")>()),
  assertWorkspaceUsable: vi.fn(async () => undefined),
}));

import { _testing, dispatch } from "../handler";
import type { EffectiveUser } from "@/server/auth/effective-user";

const developer = {
  id: "u2",
  role: "DEVELOPER",
  workspaceId: "w1",
  permissions: ["pulse", "pulse.manage"],
} as unknown as EffectiveUser;
const superAdmin = { ...developer, id: "u0", role: "SUPER_ADMIN" } as unknown as EffectiveUser;

async function call(name: string, args: Record<string, unknown>, user: EffectiveUser) {
  const tool = _testing.TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(user, args);
}

const text = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

beforeEach(() => {
  store.listParams = undefined;
  store.visible = true;
  store.scan = null;
  store.listError = null;
});

describe("list_pulse_scans", () => {
  it("scopes a viewer without every client to their clients and their own scans", async () => {
    await call("list_pulse_scans", {}, developer);
    expect(store.listParams).toEqual({ clientId: undefined, clientIds: ["client-mine"], triggeredByUserId: "u2" });
  });

  it("leaves someone who sees every client unscoped", async () => {
    await call("list_pulse_scans", {}, superAdmin);
    expect(store.listParams).toEqual({ clientId: undefined, clientIds: null, triggeredByUserId: null });
  });
});

describe("pulse_scan_result", () => {
  const scan = (status: string) => ({
    id: "s1",
    status,
    inputUrl: "https://example.com",
    inputGithubRepo: null,
    projectName: "Example",
    healthScore: null,
    techStack: [],
    checks: [],
    platform: null,
    inputType: "URL",
  });

  it("reads a scan the viewer may not see as not found", async () => {
    store.scan = scan("COMPLETED");
    store.visible = false;
    const out = await call("pulse_scan_result", { scanId: "s1" }, developer);
    expect(text(out)).toContain("Scan not found.");
  });

  it("gives the handover only to someone who may see the scan", async () => {
    store.scan = scan("COMPLETED");
    store.visible = false;
    expect(text(await call("pulse_scan_result", { scanId: "s1", handover: true }, developer))).toContain("Scan not found.");
    store.visible = true;
    expect(text(await call("pulse_scan_result", { scanId: "s1", handover: true }, developer))).toContain("# Example: handover");
  });

  it("reports a running scan as running, not FAILED", async () => {
    store.scan = scan("RUNNING");
    const out = await call("pulse_scan_result", { scanId: "s1" }, developer);
    expect(text(out)).toMatch(/RUNNING/);
    expect(text(out)).toMatch(/Still running/);
    expect(text(out)).not.toMatch(/FAILED/);
  });
});

describe("errors from a tool", () => {
  it("never pass a Prisma message to the caller", async () => {
    const err = new Error('Invalid `prisma.pulseScan.findMany()` invocation: column "secret_col" does not exist');
    err.name = "PrismaClientKnownRequestError";
    store.listError = err;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await dispatch(developer, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_pulse_scans", arguments: {} },
    });
    const body = JSON.stringify(res);
    expect(body).not.toMatch(/secret_col|prisma\.pulseScan/);
    expect(body).toMatch(/Something went wrong on our side/);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });

  it("keep a plain message written for the person", async () => {
    store.listError = new Error("Client not found.");
    const res = await dispatch(developer, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_pulse_scans", arguments: {} },
    });
    expect(JSON.stringify(res)).toMatch(/Client not found\./);
  });
});
