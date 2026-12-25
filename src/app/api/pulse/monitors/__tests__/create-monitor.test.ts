// Setting up a monitor starts a paid scan every night, so it needs what running a scan needs.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: {} as Record<string, unknown> }));
const createMonitor = vi.hoisted(() => vi.fn(async () => ({ id: "m1" })));
const updateMonitor = vi.hoisted(() => vi.fn(async () => ({ id: "m1" })));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/auth/effective-user", async (orig) => ({ ...(await orig<typeof import("@/server/auth/effective-user")>()), getEffectiveUserOrNull: vi.fn(async () => state.user) }));
vi.mock("@/server/pulse-agents/monitor", () => ({ listMonitors: vi.fn(), createMonitor, updateMonitor, deleteMonitor: vi.fn() }));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: vi.fn() }));
vi.mock("@/server/workspaces/scope", () => ({ workspaceIdForRequest: vi.fn(async () => "ws1") }));

import { POST } from "../route";
import { PATCH } from "../[monitorId]/route";

const post = () => POST(new Request("https://x.test/api/pulse/monitors", { method: "POST", body: JSON.stringify({ projectName: "Harbour", inputType: "URL", inputUrl: "https://harbour.test/?utm_source=ad" }) }) as never);
const as = (role: string, ...permissions: string[]) => { state.user = { id: "u1", role, permissions, workspaceId: "ws1" }; };

beforeEach(() => createMonitor.mockClear());

describe("creating a Pulse monitor", () => {
  it("is refused to a guest, whatever else they were given", async () => {
    as("GUEST", "pulse.manage", "ai.generate");
    expect((await post()).status).toBe(403);
    expect(createMonitor).not.toHaveBeenCalled();
  });
  it("is refused without AI, which the nightly scan spends", async () => {
    as("DEVELOPER", "pulse.manage");
    expect((await post()).status).toBe(403);
    expect(createMonitor).not.toHaveBeenCalled();
  });
  it("goes through for someone who can do both", async () => {
    as("DEVELOPER", "pulse.manage", "ai.generate");
    expect((await post()).status).toBe(201);
    // Watched without the tag the address was copied with.
    expect(createMonitor).toHaveBeenCalledWith("ws1", expect.objectContaining({ inputUrl: "https://harbour.test/" }), expect.any(String));
  });
});

describe("changing a Pulse monitor", () => {
  const patch = (body: object) => PATCH(new Request("https://x.test/api/pulse/monitors/m1", { method: "PATCH", body: JSON.stringify(body) }) as never, { params: Promise.resolve({ monitorId: "m1" }) });
  it("can't be turned up without AI, but can always be turned off or have its alert changed", async () => {
    as("DEVELOPER", "pulse.manage");
    for (const body of [{ frequency: "DAILY" }, { isActive: true }]) expect((await patch(body)).status).toBe(403);
    for (const body of [{ frequency: "OFF" }, { isActive: false }, { alertThreshold: 5 }]) expect((await patch(body)).status).toBe(200);
  });
  it("can be turned up by someone who can run a scan", async () => {
    as("DEVELOPER", "pulse.manage", "ai.generate");
    expect((await patch({ frequency: "DAILY" })).status).toBe(200);
  });
});
