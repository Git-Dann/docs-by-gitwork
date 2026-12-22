import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  current: vi.fn(), membership: vi.fn(), available: vi.fn(), open: vi.fn(),
  search: vi.fn(), pages: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { wikiTextPage: { findMany: mocks.pages } } }));
vi.mock("@/server/auth/effective-user", () => ({ requireAuthedUser: mocks.current }));
vi.mock("@/server/mcp/auth", () => ({ resolveEffectiveUserById: mocks.membership }));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({ assertAssistantAvailable: mocks.available }));
vi.mock("@/server/dispatch/assistant/scope", () => ({ openScope: mocks.open }));
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge: mocks.search }));

import { evidence, pilotConfig, recheckForWorker } from "../local-pilot";
import { POST as ask } from "@/app/api/dispatch/local/route";
import { POST as collect } from "@/app/api/dispatch/local/worker/route";

const origin = "https://example.invalid";
const actor = { id: "reader", workspaceId: "workspace" };
const page = {
  id: "page-one", title: "Checklist", content: "A retest is required.",
  updatedAt: new Date("2026-01-02T09:00Z"),
};
const hit = {
  sourceType: "page", clientId: "example", sourceId: page.id, date: "2026-01-02",
  teamOnly: false, snippet: page.content,
};
function request(site = "same-origin") {
  return new Request(origin, { method: "POST",
    headers: { origin, "sec-fetch-site": site, "content-type": "application/json" },
    body: JSON.stringify({ action: "ask", question: "retest", client: "example" }),
  });
}

describe("Dispatch local evidence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("DISPATCH_PILOT_USER", actor.id);
    vi.stubEnv("DISPATCH_PILOT_WORKSPACE", actor.workspaceId);
    vi.stubEnv("DISPATCH_PILOT_ORIGIN", origin);
    vi.stubEnv("DISPATCH_PILOT_CLIENT", "example");
    vi.stubEnv("DISPATCH_PILOT_PAGES", page.id);
    vi.stubEnv("DISPATCH_PILOT_WORKER_SHA256", "0".repeat(64));
    vi.stubEnv("ENCRYPTION_KEY", "test-only");
    mocks.current.mockResolvedValue(actor);
    mocks.membership.mockResolvedValue(actor);
    mocks.open.mockResolvedValue({ user: actor, client: { id: "example", name: "Example" } });
    mocks.pages.mockResolvedValue([page]);
    mocks.search.mockResolvedValue({ hits: [hit] });
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("stays disabled without a reviewed list of Pages", async () => {
    vi.stubEnv("DISPATCH_PILOT_PAGES", "");
    expect(pilotConfig()).toBeNull();
    expect((await ask(request())).status).toBe(403);
  });

  it("refuses cross-origin requests, other accounts and preview identities", async () => {
    expect((await ask(request("cross-site"))).status).toBe(403);
    for (const change of [{ id: "other" }, { workspaceId: "other" }, { previewedBy: "other" }]) {
      mocks.current.mockResolvedValueOnce({ ...actor, ...change });
      expect((await ask(request())).status).toBe(403);
    }
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("denies a browser session or missing worker credential before reading a job", async () => {
    expect((await collect(request())).status).toBe(403);
    const missing = new Request(origin, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "claim" }) });
    expect((await collect(missing)).status).toBe(403);
    expect(mocks.membership).not.toHaveBeenCalled();
  });

  it("rechecks current workspace membership when the worker collects a request", async () => {
    const cfg = pilotConfig()!;
    mocks.membership.mockResolvedValue(null);
    await expect(recheckForWorker(cfg)).rejects.toThrow();
    expect(mocks.membership).toHaveBeenCalledWith(actor.id, actor.workspaceId, { onlyThisWorkspace: true });
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("uses keyword search within the approved Pages and drops changed or out-of-scope content", async () => {
    const ctx = await recheckForWorker(pilotConfig()!);
    mocks.search.mockResolvedValue({ hits: [hit, { ...hit, sourceId: "different" },
      { ...hit, teamOnly: true }, { ...hit, clientId: "other" }, { ...hit, sourceType: "task" }] });
    const hits = await evidence(ctx, "retest");
    expect(hits.map(h => h.text)).toEqual([page.content]);
    expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ canSeeMoney: false }),
      expect.objectContaining({ wordsOnly: true, types: ["page"], sourceIds: [page.id] }));
    expect(mocks.pages.mock.calls[0][0].where).toMatchObject({
      archivedAt: null, teamOnly: false, id: { in: [page.id] },
      wiki: { clientId: "example", client: { workspaceId: actor.workspaceId } },
    });
    mocks.pages.mockResolvedValue([{ ...page, content: "The decision has changed." }]);
    expect(await evidence(ctx, "retest")).toEqual([]);
  });
});
