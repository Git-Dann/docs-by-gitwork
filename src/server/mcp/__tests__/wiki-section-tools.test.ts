/**
 * The MCP switches on the rest of a client's wiki (§188): Launchpad, Requests, Updates,
 * Resources, monitors and Code Handover reach their own toggles, and add_changelog_entry makes
 * the Changelog appear, with the same rank rule as the app's route.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { store, toggle } = vi.hoisted(() => {
  const store = {
    toggled: [] as Array<[string, string, boolean]>,
    entries: [] as Array<Record<string, unknown>>,
  };
  const toggle = (name: string) => async (clientId: string, enabled: boolean) => void store.toggled.push([name, clientId, enabled]);
  return { store, toggle };
});

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/clients", async (orig) => ({
  ...(await orig<typeof import("@/server/clients")>()),
  listDerivedClients: vi.fn(async () => ({
    clients: [{ id: "client-1", slug: "campfire", name: "Campfire", status: "ACTIVE", devCount: 0 }],
  })),
}));
// A developer sees the clients they're assigned to; Campfire is one of them here.
vi.mock("@/server/tasks", async (orig) => ({
  ...(await orig<typeof import("@/server/tasks")>()),
  assignedClientIds: async () => ["client-1"],
}));
vi.mock("@/server/launchpad", async (orig) => ({ ...(await orig<typeof import("@/server/launchpad")>()), setLaunchpadEnabled: toggle("launchpad") }));
vi.mock("@/server/wiki", async (orig) => ({
  ...(await orig<typeof import("@/server/wiki")>()),
  setWikiIntakeEnabled: toggle("requests"),
  addChangelogEntry: vi.fn(async (clientId: string, input: Record<string, unknown>) => {
    const entry = { id: "e1", clientId, status: "PENDING", ...input };
    store.entries.push(entry);
    return entry;
  }),
}));
vi.mock("@/server/wiki-updates", async (orig) => ({ ...(await orig<typeof import("@/server/wiki-updates")>()), setWikiUpdatesEnabled: toggle("updates") }));
vi.mock("@/server/wiki-documents", async (orig) => ({ ...(await orig<typeof import("@/server/wiki-documents")>()), setWikiDocumentsEnabled: toggle("resources") }));
vi.mock("@/server/wiki-monitors", async (orig) => ({ ...(await orig<typeof import("@/server/wiki-monitors")>()), setWikiMonitorsEnabled: toggle("monitors") }));
vi.mock("@/server/wiki-code", async (orig) => ({ ...(await orig<typeof import("@/server/wiki-code")>()), setWikiCodeHandoverEnabled: toggle("code-handover") }));

import { _testing } from "../handler";
import type { EffectiveUser } from "@/server/auth/effective-user";

const admin = { id: "u1", role: "SUPER_ADMIN", permissions: [] } as unknown as EffectiveUser;
const developer = { id: "u2", role: "DEVELOPER", permissions: ["clients.seeAll"] } as unknown as EffectiveUser;
const guest = { id: "u3", role: "GUEST", permissions: ["clients.seeAll"] } as unknown as EffectiveUser;

async function call(name: string, args: Record<string, unknown>, user: EffectiveUser = admin) {
  const tool = _testing.TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(user, args);
}

beforeEach(() => {
  store.toggled = [];
  store.entries = [];
});

describe("enable_wiki_section: the rest of + Add new", () => {
  it("reaches each section's own toggle", async () => {
    for (const section of ["launchpad", "requests", "updates", "resources", "monitors", "code-handover"]) {
      await call("enable_wiki_section", { client: "campfire", section, enabled: true });
    }
    await call("enable_wiki_section", { client: "campfire", section: "requests", enabled: false });
    expect(store.toggled).toEqual([
      ["launchpad", "client-1", true],
      ["requests", "client-1", true],
      ["updates", "client-1", true],
      ["resources", "client-1", true],
      ["monitors", "client-1", true],
      ["code-handover", "client-1", true],
      ["requests", "client-1", false],
    ]);
  });

  it("has no Changelog switch, refuses an unknown section, and needs 'Manage clients'", async () => {
    await expect(call("enable_wiki_section", { client: "campfire", section: "changelog", enabled: true })).rejects.toThrow();
    await expect(call("enable_wiki_section", { client: "campfire", section: "nope", enabled: true })).rejects.toThrow();
    await expect(call("enable_wiki_section", { client: "campfire", section: "launchpad", enabled: true }, developer)).rejects.toThrow();
    expect(store.toggled).toEqual([]);
  });
});

describe("add_changelog_entry", () => {
  it("adds a pending entry for the client, as a developer", async () => {
    await call("add_changelog_entry", { client: "campfire", platform: "WEB", version: "1.4.0", title: "Trends feed" }, developer);
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]).toMatchObject({ clientId: "client-1", platform: "WEB", version: "1.4.0", title: "Trends feed" });
  });

  it("refuses a guest, a bad platform and a bad date", async () => {
    await expect(call("add_changelog_entry", { client: "campfire", platform: "WEB", version: "1", title: "x" }, guest)).rejects.toThrow();
    await expect(call("add_changelog_entry", { client: "campfire", platform: "MAC", version: "1", title: "x" })).rejects.toThrow();
    await expect(call("add_changelog_entry", { client: "campfire", platform: "WEB", version: "1", title: "x", releasedAt: "soon" })).rejects.toThrow();
    expect(store.entries).toEqual([]);
  });
});
