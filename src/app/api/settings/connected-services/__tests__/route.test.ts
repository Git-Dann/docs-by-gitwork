// @vitest-environment node
/** Gitwork's answer from this route is unchanged by the Connections page (§424); a business gets `extras`. */
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ isGitwork: true }));
vi.mock("@/server/auth/effective-user", () => ({
  requireAuthedUser: vi.fn(async () => ({ id: "u1", workspaceId: "ws", role: "ADMIN" })),
}));
vi.mock("@/server/connections/status", () => ({
  connectedServicesFor: vi.fn(async () => ({ isGitwork: state.isGitwork, slack: {}, google: {}, github: {} })),
}));
const extrasFor = vi.hoisted(() => vi.fn(async () => ({ slack: { channelCount: 2 } })));
vi.mock("@/server/connections/overview", () => ({ connectionsExtrasFor: extrasFor }));

import { GET } from "../route";

describe("GET /api/settings/connected-services", () => {
  it("leaves Gitwork's answer as it was: no extras, nothing extra read", async () => {
    state.isGitwork = true;
    const body = await (await GET(new Request("http://x/api/settings/connected-services"))).json();
    expect(JSON.stringify(body)).not.toContain("extras");
    expect(extrasFor).not.toHaveBeenCalled();
  });
  it("adds the Connections facts for a business", async () => {
    state.isGitwork = false;
    const body = await (await GET(new Request("http://x/api/settings/connected-services"))).json();
    expect(JSON.stringify(body)).toContain('"extras":{"slack":{"channelCount":2}}');
  });
});
