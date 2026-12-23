/**
 * Connecting a tool, from Add to live (CLAUDE.md §193, §445), on an in-memory database: what a
 * link can and can't do, and what is kept.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ProviderSource } from "@/server/integrations/adapters/types";

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb>, sources: [] as unknown[], scopes: [] as unknown[], refuse: null as Error | null, audit: [] as { action: string; metadata?: unknown }[] }));

vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  const find = h.db.prisma.integrationConnection.findFirst;
  h.db.prisma.integrationConnection.findFirst = async (a) => {
    const row = await find(a);
    return row && { ...row, client: { name: "Acme", workspaceId: "ws1" } };
  };
  return { prisma: h.db.prisma };
});
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: async (e: (typeof h.audit)[number]) => void h.audit.push(e) }));
vi.mock("@/server/rate-limit", () => ({ assertWithinRateLimit: async () => undefined }));
vi.mock("@/server/public-links", () => ({ loadPublicHost: async () => "docs.acme.test" }));
vi.mock("@/server/integrations/adapters", () => {
  const adapter = {
    async listScopes(s: unknown) {
      h.sources.push(s);
      if (h.refuse) throw h.refuse;
      return h.scopes;
    },
    account: async () => "Sam at Acme",
  };
  return { ADAPTERS: Object.fromEntries(["JIRA", "LINEAR", "TRELLO", "FEED", "AI"].map((p) => [p, adapter])) };
});

import {
  chooseScopeForLink,
  connectLinkView,
  createCollector,
  createConnectLink,
  disconnectConnection,
  listClientConnections,
  listScopesForLink,
  readCredentialFields,
  removeConnection,
  saveCredentialsForLink,
} from "@/server/integrations/connections";
import { openSecrets } from "@/server/integrations/credentials";
import { hashToken } from "@/server/integrations/tokens";
import { ProviderError } from "@/server/integrations/adapters/types";
import { GET as start } from "@/app/api/integration-connect/[token]/start/route";
import { GET as callback } from "@/app/api/integrations/jira/callback/route";

const who = { workspaceId: "ws1", clientId: "c1", actorId: "u1" };
const T = () => h.db.tables;
const tokenOf = (url: string) => url.split("/connect/")[1];
const KEY = { apiKey: "lin_api_secret" };

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.NEXTAUTH_URL = "https://foundry.example";
  process.env.ATLASSIAN_CLIENT_ID = "cid";
  process.env.ATLASSIAN_CLIENT_SECRET = "csecret";
});
beforeEach(() => {
  h.db.reset();
  h.sources = [];
  h.audit = [];
  h.refuse = null;
  h.scopes = [
    { id: "team1", name: "Engineering", url: "https://linear.app/acme/team/ENG", groupId: "org", groupName: "Acme" },
    { id: "team2", name: "Design", url: null, groupId: "org", groupName: "Acme" },
  ];
});

async function goLive(scopeId = "team1") {
  const made = await createConnectLink({ ...who, provider: "LINEAR" });
  const token = tokenOf(made.connectUrl);
  await saveCredentialsForLink(token, KEY);
  await chooseScopeForLink(token, { groupId: "org", scopeId });
  return { token, id: made.connection.id };
}

describe("a pasted key, start to finish", () => {
  it("is tried, kept encrypted, and the link is spent once something is chosen", async () => {
    const made = await createConnectLink({ ...who, provider: "LINEAR" });
    expect(made.connectUrl).toMatch(/^https:\/\/docs\.acme\.test\/connect\//);
    const token = tokenOf(made.connectUrl);
    expect(T().connections[0].connectTokenHash).toBe(hashToken(token));
    expect(JSON.stringify(T())).not.toContain(token);
    expect(await connectLinkView(token)).toMatchObject({ step: "credentials", clientName: "Acme", fields: [{ name: "apiKey" }] });

    await saveCredentialsForLink(token, { ...KEY, extra: "ignored" });
    expect((h.sources[0] as ProviderSource).secrets).toEqual(KEY);
    expect(JSON.stringify(T())).not.toContain("lin_api_secret");
    expect(openSecrets(T().connections[0].credentials as string)).toEqual(KEY);
    expect(await connectLinkView(token)).toMatchObject({ step: "choose-scope" });
    expect(await listScopesForLink(token)).toEqual([{ id: "org", name: "Acme", scopes: [{ id: "team1", name: "Engineering" }, { id: "team2", name: "Design" }] }]);

    await chooseScopeForLink(token, { groupId: "org", scopeId: "team1" });
    expect(T().connections[0]).toMatchObject({ status: "CONNECTED", scopeKey: "team1", scopeName: "Engineering", siteName: "Acme", connectedByName: "Sam at Acme" });
    expect(await connectLinkView(token)).toEqual({ provider: "LINEAR", clientName: "Acme", sends: false, step: "done", scopeName: "Engineering" });
    await expect(saveCredentialsForLink(token, { apiKey: "someone-elses" })).rejects.toMatchObject({ status: 410 });
    await expect(listScopesForLink(token)).rejects.toMatchObject({ status: 410 });

    // Neither the card nor the audit trail ever carries the key.
    expect(JSON.stringify([await listClientConnections("ws1", "c1"), h.audit])).not.toContain("lin_api_secret");
  });

  it("isn't kept when the tool refuses it, or when it can see nothing", async () => {
    const token = tokenOf((await createConnectLink({ ...who, provider: "LINEAR" })).connectUrl);
    h.refuse = new ProviderError("Linear refused the key.", true);
    await expect(saveCredentialsForLink(token, KEY)).rejects.toThrow("Linear refused the key.");
    h.refuse = null;
    h.scopes = [];
    await expect(saveCredentialsForLink(token, KEY)).rejects.toThrow("can't see any teams");
    expect(T().connections[0].credentials).toBeNull();
  });

  it("can only choose what the key can see", async () => {
    const token = tokenOf((await createConnectLink({ ...who, provider: "LINEAR" })).connectUrl);
    await expect(chooseScopeForLink(token, { groupId: "org", scopeId: "team1" })).rejects.toMatchObject({ status: 409 });
    await saveCredentialsForLink(token, KEY);
    await expect(chooseScopeForLink(token, { groupId: "org", scopeId: "nope" })).rejects.toThrow("isn't visible");
    await expect(chooseScopeForLink(token, { groupId: "other", scopeId: "team1" })).rejects.toThrow("isn't visible");
  });
});

it("asks for the fields a tool needs, and refuses what can't be a key", () => {
  expect(() => readCredentialFields("TRELLO", { apiKey: "a" })).toThrow("Token is needed.");
  expect(() => readCredentialFields("LINEAR", { apiKey: "a\r\nX-Evil: 1" })).toThrow("characters in it");
  expect(readCredentialFields("FEED", { url: " https://a.test/x " })).toEqual({ url: "https://a.test/x" });
  expect(readCredentialFields("FEED", { url: "https://a.test", authorization: "Bearer abc" })).toMatchObject({ authorization: "Bearer abc" });
});

describe("links", () => {
  it("a made-up, expired or replaced link opens nothing", async () => {
    expect(await connectLinkView("nope")).toBeNull();
    const first = tokenOf((await createConnectLink({ ...who, provider: "LINEAR" })).connectUrl);
    const second = tokenOf((await createConnectLink({ ...who, provider: "LINEAR" })).connectUrl);
    expect(T().connections).toHaveLength(1);
    expect(await connectLinkView(first)).toBeNull();
    T().connections[0].connectExpiresAt = new Date(Date.now() - 1);
    expect(await connectLinkView(second)).toMatchObject({ step: "expired" });
    await expect(saveCredentialsForLink(second, KEY)).rejects.toMatchObject({ status: 410 });
  });

  it("a second Add for a tool that's live makes a second connection", async () => {
    await goLive();
    await createConnectLink({ ...who, provider: "LINEAR" });
    expect(T().connections).toHaveLength(2);
  });

  it("a fresh link for a live connection asks for the key again, and doesn't stop it syncing", async () => {
    const { id } = await goLive();
    const token = tokenOf((await createConnectLink({ ...who, provider: "LINEAR", connectionId: id })).connectUrl);
    expect(T().connections).toHaveLength(1);
    expect(T().connections[0].status).toBe("CONNECTED");
    expect(await connectLinkView(token)).toMatchObject({ step: "credentials" });
  });

  it("won't refresh another client's connection, or make a link for the collector", async () => {
    const { id } = await goLive();
    await expect(createConnectLink({ ...who, clientId: "c2", provider: "LINEAR", connectionId: id })).rejects.toMatchObject({ status: 404 });
    await expect(createConnectLink({ ...who, workspaceId: "ws2", provider: "LINEAR", connectionId: id })).rejects.toMatchObject({ status: 404 });
    await expect(createConnectLink({ ...who, provider: "AI" })).rejects.toThrow("isn't connected with a link");
  });
});

describe("the same thing twice", () => {
  it("is refused while another connection is live, but not across businesses", async () => {
    await goLive();
    await expect(goLive()).rejects.toMatchObject({ status: 409 });
    T().connections[0].workspaceId = "ws2";
    T().connections = T().connections.slice(0, 1);
    await expect(goLive()).resolves.toBeTruthy();
  });

  it("connected again after being switched off, takes over the old cards instead of duplicating them", async () => {
    const { id } = await goLive();
    T().links.push({ id: "l1", connectionId: id, entityType: "TASK", externalId: "e1", localId: "t1" });
    T().reviews.push({ id: "r1", connectionId: id, externalId: "e2", status: "SKIPPED" });
    await disconnectConnection({ ...who, connectionId: id });
    expect(T().connections[0]).toMatchObject({ status: "DISCONNECTED", credentials: null });
    const again = await goLive();
    expect(again.id).not.toBe(id);
    expect(T().connections.map((c) => c.id)).toEqual([again.id]);
    expect([T().links[0].connectionId, T().reviews[0].connectionId]).toEqual([again.id, again.id]);
  });

  it("doesn't send what built up while a card only followed the tool (§447)", async () => {
    for (const [sendChanges, holds] of [[false, null], [true, {}]] as const) {
      h.db.reset();
      const { id } = await goLive();
      T().connections[0].sendChanges = sendChanges;
      T().links.push({ id: "l1", connectionId: id, entityType: "TASK", externalId: "e1", localId: "t1", holds: {}, localSeenAt: new Date() });
      await disconnectConnection({ ...who, connectionId: id });
      await goLive();
      expect(T().links[0].holds).toEqual(holds);
    }
  });
});

it("removing or disconnecting only reaches this client's own", async () => {
  const { id } = await goLive();
  for (const wrong of [{ clientId: "c2" }, { workspaceId: "ws2" }]) {
    await expect(removeConnection({ ...who, ...wrong, connectionId: id })).rejects.toMatchObject({ status: 404 });
    await expect(disconnectConnection({ ...who, ...wrong, connectionId: id })).rejects.toMatchObject({ status: 404 });
  }
  await removeConnection({ ...who, connectionId: id });
  expect(T().connections).toHaveLength(0);
});

describe("the AI collector", () => {
  it("is ready at once, named after its source, its text kept encrypted", async () => {
    const c = await createCollector({ ...who, links: ["https://www.acme.test/roadmap", "https://b.test"], text: "Private notes" });
    expect(c).toMatchObject({ provider: "AI", status: "CONNECTED", scopeName: "acme.test and 1 more" });
    expect(JSON.stringify(T())).not.toContain("Private notes");
    expect(openSecrets(T().connections[0].credentials as string)).toMatchObject({ links: "https://www.acme.test/roadmap\nhttps://b.test", text: "Private notes" });
  });
  it("needs something to read", async () => {
    await expect(createCollector({ ...who, links: [], text: "  " })).rejects.toThrow("Add a link or paste some text.");
  });
});

describe("Atlassian's round trip", () => {
  // What the app sees behind the proxy: its own container's address, not the site's.
  const INTERNAL = "https://0.0.0.0:3000";
  const req = (path: string, cookie?: string) => new NextRequest(`${INTERNAL}${path}`, cookie ? { headers: { cookie: `foundry_connect=${cookie}` } } : undefined);
  const go = (token: string) => start(req(`/api/integration-connect/${token}/start`), { params: Promise.resolve({ token }) });

  it("always comes back to the site, never the container's own address (it did, from §193 to §445)", async () => {
    const token = tokenOf((await createConnectLink({ ...who, provider: "JIRA" })).connectUrl);
    const out = await go(token);
    const to = new URL(out.headers.get("location")!);
    expect(to.host).toBe("auth.atlassian.com");
    expect(to.searchParams.get("redirect_uri")).toBe("https://foundry.example/api/integrations/jira/callback");
    const state = to.searchParams.get("state")!;

    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("/oauth/token/accessible")
        ? Response.json([{ id: "cloud", url: "https://acme.atlassian.net", name: "acme", scopes: ["read:jira-work"] }])
        : Response.json({ access_token: "at", refresh_token: "rt", expires_in: 3600 }),
    );
    try {
      const back = await callback(req(`/api/integrations/jira/callback?code=x&state=${state}`, token));
      expect(back.headers.get("location")).toBe(`https://foundry.example/connect/${token}`);
      expect(await connectLinkView(token)).toMatchObject({ step: "choose-scope" });
      // The state works once.
      const twice = await callback(req(`/api/integrations/jira/callback?code=x&state=${state}`, token));
      expect(decodeURIComponent(twice.headers.get("location")!)).toBe(`https://foundry.example/connect/${token}?error=That approval didn't come from this browser.`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends a refusal and a dead link to the site too", async () => {
    const token = tokenOf((await createConnectLink({ ...who, provider: "JIRA" })).connectUrl);
    expect((await callback(req("/api/integrations/jira/callback?error=access_denied", token))).headers.get("location")).toMatch(/^https:\/\/foundry\.example\/connect\//);
    expect((await go("dead")).headers.get("location")).toMatch(/^https:\/\/foundry\.example\/connect\/dead\?error=/);
    expect((await callback(req("/api/integrations/jira/callback?code=x&state=y"))).status).toBe(400);
  });

  it("only starts for a Jira link", async () => {
    const token = tokenOf((await createConnectLink({ ...who, provider: "LINEAR" })).connectUrl);
    expect(decodeURIComponent((await go(token)).headers.get("location")!)).toContain("connects a different tool");
  });
});
