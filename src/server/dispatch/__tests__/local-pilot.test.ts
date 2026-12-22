import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  current: vi.fn(), membership: vi.fn(), available: vi.fn(), open: vi.fn(),
  search: vi.fn(), pages: vi.fn(), workspace: vi.fn(), facts: vi.fn(), mobile: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: {
  workspace: { findUnique: mocks.workspace }, wikiTextPage: { findMany: mocks.pages },
  clientFact: { findMany: mocks.facts },
} }));
vi.mock("@/server/auth/request-user", () => ({ getRequestUser: mocks.mobile }));
vi.mock("@/server/auth/effective-user", () => ({ requireAuthedUser: mocks.current }));
vi.mock("@/server/mcp/auth", () => ({ resolveEffectiveUserById: mocks.membership }));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({ assertAssistantAvailable: mocks.available }));
vi.mock("@/server/dispatch/assistant/scope", () => ({ openScope: mocks.open }));
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge: mocks.search }));

import { evidence, pilotConfig, recheckForWorker } from "../local-pilot";
import { POST as phone } from "@/app/api/v1/memory/ask/route";
import { POST as ask } from "@/app/api/dispatch/local/route";
import { POST as collect } from "@/app/api/dispatch/local/worker/route";

const origin = "https://example.invalid";
const actor = { role: "ADMIN", id: "reader", workspaceId: "workspace" };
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
    vi.stubEnv("DISPATCH_PILOT_FACTS", "");
    vi.stubEnv("DISPATCH_PILOT_BRIEF", "");
    vi.stubEnv("DISPATCH_PILOT_USER", actor.id);
    vi.stubEnv("DISPATCH_PILOT_WORKSPACE", actor.workspaceId);
    vi.stubEnv("DISPATCH_PILOT_ORIGIN", origin);
    vi.stubEnv("DISPATCH_PILOT_CLIENT", "example");
    vi.stubEnv("DISPATCH_PILOT_PAGES", page.id);
    vi.stubEnv("DISPATCH_PILOT_WORKER_SHA256", "0".repeat(64));
    vi.stubEnv("ENCRYPTION_KEY", "test-only");
    mocks.current.mockResolvedValue(actor);
    mocks.mobile.mockReturnValue(actor);
    mocks.facts.mockResolvedValue([]);
    mocks.membership.mockResolvedValue(actor);
    mocks.open.mockResolvedValue({ user: actor, client: { id: "example", slug: "example", name: "Example" } });
    mocks.workspace.mockResolvedValue({ modulesRestricted: false, enabledModules: [], disabledModules: [] });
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
    for (const change of [{ id: "other" }, { workspaceId: "other" }, { previewedBy: "other" }, { supportGrantId: "support" }]) {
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

  it("requires the exact client and refuses external roles even on the configured account", async () => {
    mocks.open.mockResolvedValueOnce({ user: actor, client: { id: "example", name: "Example", slug: "another" } });
    expect((await ask(request())).status).toBe(403);
    mocks.current.mockResolvedValueOnce({ ...actor, role: "GUEST" });
    expect((await ask(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("checks Portal access again for the browser and worker, including workspace switches", async () => {
    for (const workspace of [
      null,
      { modulesRestricted: true, enabledModules: [], disabledModules: [] },
      { modulesRestricted: false, enabledModules: [], disabledModules: ["clients"] },
      { modulesRestricted: true, enabledModules: ["clients"], disabledModules: ["clients"] },
    ]) {
      mocks.workspace.mockResolvedValue(workspace);
      expect((await ask(request())).status).toBe(403);
      await expect(recheckForWorker(pilotConfig()!)).rejects.toThrow();
    }
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("allows only the same signed-in phone user and enabled Portal", async () => {
    const check = () => phone(new Request(origin, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test-only" },
      body: JSON.stringify({ client: "example", action: "access" }),
    }));
    expect(await (await check()).json()).toEqual({ brief: false, facts: false });
    mocks.mobile.mockReturnValueOnce({ ...actor, workspaceId: "another" });
    expect((await check()).status).toBe(403);
    mocks.mobile.mockReturnValueOnce(null);
    expect((await check()).status).toBe(403);
    mocks.workspace.mockResolvedValueOnce({ modulesRestricted: false, enabledModules: [], disabledModules: ["clients"] });
    expect((await check()).status).toBe(403);
    expect(mocks.facts).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("keeps current client decisions, links to the source and respects the meetings switch", async () => {
    vi.stubEnv("DISPATCH_PILOT_FACTS", "enabled");
    const ctx = await recheckForWorker(pilotConfig()!);
    const record = {
      id: "entry", kind: "decision", sourceType: "meeting", sourceId: "review", sourceTitle: "Release",
      sourceDate: new Date("2025-03-05T12:00:00Z"), text: "We need another retest before launch.",
      hiddenAt: null, supersededById: null, price: false,
    };
    mocks.search.mockResolvedValue({ hits: [] });
    mocks.facts.mockResolvedValue([
      record, { ...record, id: "obsolete", supersededById: "entry" },
      { ...record, id: "hidden", hiddenAt: new Date() }, { ...record, id: "commercial", price: true },
      { ...record, id: "other", text: "The pilot includes a new form." },
    ]);
    const matches = await evidence(ctx, "What did we agree about testing?");
    expect(matches.map(m => [m.title, m.text, m.href])).toEqual([
      ["Decision · Release", record.text, "/app/portal/example?meeting=review"],
    ]);
    expect(mocks.facts.mock.calls[0][0].where).toMatchObject({
      workspaceId: actor.workspaceId, clientId: "example", hiddenAt: null, supersededById: null,
    });
    expect(await evidence(ctx, "Does the pilot need a security review?")).toEqual([]);
    mocks.workspace.mockResolvedValueOnce({ dispatchConfig: { disabledSources: ["meetings"] } });
    expect(await evidence(ctx, "What did we agree about testing?")).toEqual([]);
    expect(mocks.facts).toHaveBeenCalledTimes(2);
  });

  it("keeps the design review separate from a later design workshop", async () => {
    vi.stubEnv("DISPATCH_PILOT_FACTS", "enabled");
    const ctx = await recheckForWorker(pilotConfig()!);
    const row = { kind: "fact", sourceType: "meeting", sourceTitle: "Minutes", price: false,
      hiddenAt: null, supersededById: null };
    mocks.search.mockResolvedValue({ hits: [] });
    mocks.facts.mockResolvedValue([
      { ...row, id: "two", sourceId: "two", sourceDate: new Date("2025-03-07T11:00Z"),
        text: "The next design workshop is in June." },
      { ...row, id: "one", sourceId: "one", sourceDate: new Date("2025-03-06T11:00Z"),
        text: "The design review has moved to Friday at 11am." },
    ]);
    for (const q of ["When is the design review?", "When is our next design review?"]) {
      expect((await evidence(ctx, q)).map(item => item.id)).toEqual(["one"]);
    }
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
