/**
 * The phone's token and Claude's MCP token are the same kind of OAuth token, so the scope is
 * the only thing keeping them apart. The OS client can only ever hold "os"; no other client can
 * ever get "os"; and each route refuses the other's token.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  token: null as null | { tokenId: string; user: { id: string }; scope: string[]; oauthClientId: string },
  connection: { workspaceId: "ws-1", revokedAt: null as Date | null } as { workspaceId: string; revokedAt: Date | null } | null,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { mcpConnection: { findUnique: vi.fn(async () => state.connection) } },
}));
vi.mock("@/server/oauth", async (orig) => ({
  ...(await orig<typeof import("@/server/oauth")>()),
  validateAccessToken: vi.fn(async () => state.token),
}));
vi.mock("@/server/mcp/auth", () => ({
  resolveMcpActor: vi.fn(async (userId: string) => (userId === "u-archived" ? null : { id: userId })),
}));

import { FOUNDRY_OS_CLIENT_ID, parseScope } from "@/server/oauth";
import { osConnectionLive, validateOsBearer } from "@/server/os/auth";

const req = () => new Request("https://foundry.test/api/os/v1/uploads", { headers: { authorization: "Bearer foundry_at_x" } });

beforeEach(() => {
  state.connection = { workspaceId: "ws-1", revokedAt: null };
});

describe("scopes", () => {
  it("the OS client gets 'os' and only 'os', whatever it asks for", () => {
    expect(parseScope("mcp", FOUNDRY_OS_CLIENT_ID)).toEqual(["os"]);
    expect(parseScope(null, FOUNDRY_OS_CLIENT_ID)).toEqual(["os"]);
  });

  it("no other client can get 'os'", () => {
    expect(parseScope("os", "some-dcr-client")).toEqual(["mcp"]);
    expect(parseScope("mcp os", "some-dcr-client")).toEqual(["mcp"]);
    expect(parseScope(undefined)).toEqual(["mcp"]);
  });
});

describe("validateOsBearer", () => {
  it("accepts an os token from the OS client, in the connection's workspace", async () => {
    state.token = { tokenId: "t", user: { id: "u-dan" }, scope: ["os"], oauthClientId: FOUNDRY_OS_CLIENT_ID };
    expect(await validateOsBearer(req())).toMatchObject({ userId: "u-dan", workspaceId: "ws-1" });
  });

  it("refuses an MCP token, a token from another client, a revoked connection, and no header", async () => {
    state.token = { tokenId: "t", user: { id: "u-dan" }, scope: ["mcp"], oauthClientId: FOUNDRY_OS_CLIENT_ID };
    expect(await validateOsBearer(req())).toBeNull();

    state.token = { tokenId: "t", user: { id: "u-dan" }, scope: ["os"], oauthClientId: "some-dcr-client" };
    expect(await validateOsBearer(req())).toBeNull();

    state.token = { tokenId: "t", user: { id: "u-dan" }, scope: ["os"], oauthClientId: FOUNDRY_OS_CLIENT_ID };
    state.connection = { workspaceId: "ws-1", revokedAt: new Date() };
    expect(await validateOsBearer(req())).toBeNull();

    expect(await validateOsBearer(new Request("https://foundry.test/api/os/v1/uploads"))).toBeNull();
  });
});

describe("osConnectionLive (agent-host tokens, §430)", () => {
  it("is true while the phone's connection is live in that workspace and the person is allowed in", async () => {
    expect(await osConnectionLive("u-dan", "ws-1")).toBe(true);
  });

  it("is false once the connection is revoked, gone, or in another workspace", async () => {
    state.connection = { workspaceId: "ws-1", revokedAt: new Date() };
    expect(await osConnectionLive("u-dan", "ws-1")).toBe(false);
    state.connection = { workspaceId: "ws-2", revokedAt: null };
    expect(await osConnectionLive("u-dan", "ws-1")).toBe(false);
    state.connection = null;
    expect(await osConnectionLive("u-dan", "ws-1")).toBe(false);
  });

  it("is false for someone archived, removed or without mcp.connect", async () => {
    expect(await osConnectionLive("u-archived", "ws-1")).toBe(false);
  });
});
