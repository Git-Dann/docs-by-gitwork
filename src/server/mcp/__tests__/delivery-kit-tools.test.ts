/**
 * The delivery-kit MCP tools: Launchpad, Code Handover, Golf Data and Design System.
 *
 * The server functions are faked with stores keyed by client, the way the real ones are keyed
 * (a Launchpad by its wiki, a code version by `module.wiki.clientId`), so a test can hand a tool
 * another client's id and see it refused before any write is attempted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  calls: [] as Array<[string, ...unknown[]]>,
}));

const CAMPFIRE = { id: "client-1", slug: "campfire", name: "Campfire" };
const WEDGE = { id: "client-2", slug: "wedge", name: "Big Wedge Golf" };

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    // "w" (the test user's workspace) is Gitwork's here (src/server/workspaces/home.ts).
    workspace: { findUnique: vi.fn(async ({ where }: { where: { slug?: string } }) => (where.slug === "gitwork" ? { id: "w" } : null)) },
    clientWiki: {
      findUnique: vi.fn(async ({ where }: { where: { clientId: string } }) =>
        where.clientId === "client-1" ? { id: "wiki-1" } : where.clientId === "client-2" ? { id: "wiki-2" } : null,
      ),
    },
  },
}));

// ── Launchpad: one kit per wiki ──────────────────────────────────────────────
function kit(prefix: string) {
  return {
    enabled: true,
    assigned: true,
    templateId: "t1",
    templateName: "Standard",
    structure: {
      modules: [
        {
          id: "foundations",
          title: "Foundations",
          alwaysOn: true,
          fields: [
            { id: `${prefix}-apple`, type: "checklist_item", label: "Apple Developer account", ownedByClient: true },
            { id: `${prefix}-company`, type: "short_text", label: "Company name" },
            { id: `custom-${prefix}`, type: "checklist_item", label: "Brand photos", custom: true },
          ],
        },
        { id: "ios", title: "iOS", fields: [{ id: `${prefix}-icons`, type: "checklist_item", label: "App icons" }] },
      ],
    },
    enabledModules: [] as string[],
    answers: {} as Record<string, unknown>,
    items: [
      {
        itemId: `${prefix}-apple`, status: "NEEDED", link: null, note: null, ownedByClient: null, updatedBy: null,
        updatedAt: "2026-12-01T00:00:00.000Z", files: [{ id: "f1", filename: "invite.pdf", mime: "application/pdf", size: 10, uploadedByKind: "client", uploadedByName: "Ann", uploadedAt: "2026-12-01T00:00:00.000Z" }],
      },
    ],
    docs: [],
    completeness: { total: 2, provided: 0, na: 0, needed: 2, percent: 0, outstanding: ["Apple Developer account", "Brand photos"] },
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}
const kits: Record<string, ReturnType<typeof kit>> = {};
const fieldIds = (wikiId: string) => kits[wikiId].structure.modules.flatMap((m) => m.fields.map((f) => f.id));

vi.mock("@/server/launchpad", () => ({
  getLaunchpadByWikiId: vi.fn(async (wikiId: string) => kits[wikiId] ?? null),
  updateLaunchpadItem: vi.fn(async (wikiId: string, itemId: string, patch: Record<string, unknown>, actor: string) => {
    s.calls.push(["updateLaunchpadItem", wikiId, itemId, patch, actor]);
    if (!fieldIds(wikiId).includes(itemId)) return null;
    const k = kits[wikiId];
    k.items = [...k.items.filter((i) => i.itemId !== itemId), { ...k.items[0], itemId, status: (patch.status as string) ?? "PROVIDED", files: [] }];
    return k;
  }),
  saveLaunchpadAnswers: vi.fn(async (wikiId: string, answers: Record<string, unknown>) => {
    s.calls.push(["saveLaunchpadAnswers", wikiId, answers]);
    Object.assign(kits[wikiId].answers, answers);
    return kits[wikiId];
  }),
  addLaunchpadCustomItem: vi.fn(async (wikiId: string, moduleId: string, input: { label: string }) => {
    s.calls.push(["addLaunchpadCustomItem", wikiId, moduleId, input]);
    const k = kits[wikiId];
    const mod = k.structure.modules.find((m) => m.id === moduleId);
    if (!mod) return null;
    mod.fields.push({ id: "custom-new", type: "checklist_item", label: input.label, custom: true } as never);
    return k;
  }),
  removeLaunchpadCustomItem: vi.fn(async (wikiId: string, itemId: string) => {
    s.calls.push(["removeLaunchpadCustomItem", wikiId, itemId]);
    return fieldIds(wikiId).includes(itemId) ? kits[wikiId] : null;
  }),
}));

// ── Code Handover: modules per client ────────────────────────────────────────
const version = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
  id, label, notes: null, isCurrent: true, isMaster: true, variantId: null,
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  createdByName: "Dan", createdByClient: false, updatedByName: null,
  files: [{ id: `${id}-f`, filename: "main.ino", language: "arduino", content: "x".repeat(30_000) }],
  ...extra,
});
const modules: Record<string, Array<Record<string, unknown> & { id: string; versions: Array<ReturnType<typeof version>> }>> = {};
const ownerOfVersion = (versionId: string) =>
  Object.entries(modules).find(([, ms]) => ms.some((m) => m.versions.some((v) => v.id === versionId)))?.[0];

vi.mock("@/server/wiki-code", () => ({
  loadWikiCodeHandover: vi.fn(async (clientId: string) => ({ enabled: true, modules: modules[clientId] ?? [] })),
  listCodeEvents: vi.fn(async (clientId: string) =>
    (modules[clientId] ?? []).flatMap((m) => [
      {
        id: `${m.id}-ev`, moduleId: m.id, moduleName: m.name, kind: "version_edited", actorName: "Dan", actorIsClient: false,
        variantId: null, versionId: m.versions[0].id, versionLabel: m.versions[0].label, variantName: null, detail: m.versions[0].label,
        before: { label: "v0", notes: null, files: [{ filename: "main.ino", language: null, content: "SECRET-OLD-COPY" }] },
        after: null, createdAt: "2026-12-02T00:00:00.000Z",
      },
    ]),
  ),
  createCodeModule: vi.fn(async (clientId: string, input: { name: string }) => {
    s.calls.push(["createCodeModule", clientId, input]);
    return { id: "m-new", name: input.name, description: null, lockedAt: null, lockedByName: null, variants: [], versions: [] };
  }),
  updateCodeModule: vi.fn(),
  createCodeVersion: vi.fn(async (clientId: string, moduleId: string, input: { label: string }, actor: unknown) => {
    s.calls.push(["createCodeVersion", clientId, moduleId, input, actor]);
    return version("v-new", input.label);
  }),
  updateCodeVersion: vi.fn(async (clientId: string, versionId: string, input: unknown) => {
    s.calls.push(["updateCodeVersion", clientId, versionId, input]);
    return ownerOfVersion(versionId) === clientId ? version(versionId, "v1.1") : null;
  }),
  restoreCodeVersion: vi.fn(async (clientId: string, versionId: string, eventId: string) => {
    s.calls.push(["restoreCodeVersion", clientId, versionId, eventId]);
    return ownerOfVersion(versionId) === clientId ? version(versionId, "v0") : null;
  }),
  createCodeVariant: vi.fn(),
  lockCodeModule: vi.fn(),
  unlockCodeModule: vi.fn(async (_c: string, _m: string, typed: string) => {
    if (typed !== "Unlock Code") throw new Error('Type "Unlock Code" to unlock it.');
    return { id: "m1", name: "Receiver", description: null, lockedAt: null, lockedByName: null, variants: [], versions: [] };
  }),
}));

// ── Golf Data and Design System ──────────────────────────────────────────────
vi.mock("@/server/golf-data-console", () => ({
  getGolfDataConsole: vi.fn(async () => ({
    updatedAt: "9 Dec, 10:00",
    rangeLabel: "2 Dec – 9 Dec",
    systemStatus: { label: "All systems operational", tone: "ok" },
    metrics: [{ key: "courses", label: "Courses", value: "1,204", sub: "course backend", tone: "ok", spark: [0.5, 0.6] }],
    providers: [{ name: "Big Wedge Course Backend", domain: "Courses", status: "Healthy", lastImport: "", nextImport: "Live", success: 88, issues: 3, live: true, apiKey: "sk-live-SECRET" }],
    datasets: { Courses: [{ version: "live", label: "Courses", records: "1,204", created: "", status: "Valid" }] },
    diff: { before: "", after: "", rows: [] },
    runs: [{ runId: "IMP-1", provider: "Courses", started: "", duration: "", status: "Succeeded" }],
    validation: { runId: "IMP-1", critical: 0, errors: 0, warnings: 1, info: 0, total: 3, affectedDatasets: 1, issues: [{ issue: "Courses missing GPS", dataset: "Courses", count: 3, severity: "Warning" }], detail: [] },
    pipeline: { providers: [], stages: [], datasets: [] },
    courses: { total: 10, added: 7, pending: 2, rejected: 1, countries: 3, missingCountry: 0, coveragePct: 100 },
    equipment: { total: 500, manufacturers: 12, categories: 5, apiKey: "sk-live-SECRET" },
    backend: { connected: true, courses: 1204, venues: 900, withGps: 1100, gpsPoints: 50000, holes: 20000, countries: 30, gpsCoveragePct: 91, missingGps: 3, missingTees: 0, baseUrl: "https://user:pw@backend" },
    credentials: { token: "sk-live-SECRET" },
  })),
}));

const TOKENS = {
  clientName: "Campfire",
  colours: { primary: [{ name: "Ember", hex: "#E4572E", role: "Primary" }], secondary: [], neutrals: [] },
  typography: { displayFont: "Fraunces", bodyFont: "Inter", systemFallback: "system-ui", scale: [] },
  spacing: { base: 4, scale: { sm: "8px" } },
  radius: { md: "8px" },
};
vi.mock("@/server/design-system", () => ({
  getClientDesignSystem: vi.fn(async () => ({
    exists: true, enabled: true, showFoundryBranding: true, guidelinesEnabled: false, tokens: TOKENS, status: "ACTIVE",
    updatedAt: "2026-12-01T00:00:00.000Z", updatedBy: "Dan", share: { enabled: true, token: "brandtok_SECRET", url: "/brand/brandtok_SECRET" },
  })),
  saveClientDesignSystem: vi.fn(async (_u: unknown, clientId: string, input: { tokens: unknown; status?: string }) => {
    s.calls.push(["saveClientDesignSystem", clientId, input]);
    return {
      exists: true, enabled: true, showFoundryBranding: true, guidelinesEnabled: false, tokens: input.tokens, status: input.status ?? "ACTIVE",
      updatedAt: "2026-12-09T00:00:00.000Z", updatedBy: "Dan", share: { enabled: false, token: "brandtok_SECRET", url: null },
    };
  }),
}));

import { buildDeliveryKitTools } from "@/server/mcp/delivery-kit-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const textResult = (payload: unknown, summary?: string) => ({
  content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }],
});
const resolveClient = async (_u: EffectiveUser, input: string) => {
  if (input === "campfire") return CAMPFIRE;
  if (input === "wedge") return WEDGE;
  throw new Error(`No client matches "${input}".`);
};
const tools = buildDeliveryKitTools({ resolveClient, textResult });
const tool = (name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u1", email: "dan@gitwork.co.uk", name: "Dan", avatarUrl: null, role: "SUPER_ADMIN",
  permissions: [], workspaceId: "w", membershipId: "m", ...over,
});
const developer = user({ id: "u2", role: "DEVELOPER", permissions: [] });
const guest = user({ id: "u3", role: "GUEST", permissions: ["clients.manage"] });
const text = (r: { content: { text: string }[] }) => r.content[0].text;
const called = (name: string) => s.calls.filter((c) => c[0] === name);

beforeEach(() => {
  s.calls = [];
  kits["wiki-1"] = kit("cf");
  kits["wiki-2"] = kit("wg");
  modules["client-1"] = [
    { id: "m1", name: "Receiver", description: null, lockedAt: null, lockedByName: null, variants: [], versions: [version("v1", "v1.0")] },
  ];
  modules["client-2"] = [
    { id: "m2", name: "Sender", description: null, lockedAt: null, lockedByName: null, variants: [], versions: [version("v2", "v2.0")] },
  ];
});

describe("Launchpad", () => {
  it("get_launchpad shows modules, items with file names, questions and what's outstanding", async () => {
    const out = text(await tool("get_launchpad").handler(user(), { client: "campfire" }));
    expect(out).toContain("Campfire's Launchpad is 0% done");
    expect(out).toContain("Still needed: Apple Developer account, Brand photos.");
    expect(out).toContain('"filename":"invite.pdf"');
    expect(out).toContain('"id":"cf-company","label":"Company name"');
    expect(out).toContain('"id":"ios","title":"iOS","enabled":false');
  });

  it("update_launchpad_item moves a requirement by label, stamped as the caller", async () => {
    const out = text(await tool("update_launchpad_item").handler(user(), { client: "campfire", item: "apple developer account", status: "PROVIDED" }));
    expect(called("updateLaunchpadItem")).toEqual([["updateLaunchpadItem", "wiki-1", "cf-apple", { status: "PROVIDED" }, "Dan"]]);
    expect(out).toContain('"Apple Developer account" on Campfire\'s Launchpad is now PROVIDED');
  });

  it("refuses another client's requirement id: it is not found, and nothing is written", async () => {
    await expect(tool("update_launchpad_item").handler(user(), { client: "campfire", item: "wg-apple", status: "NA" })).rejects.toThrow(
      /No requirement "wg-apple" on Campfire's Launchpad/,
    );
    await expect(tool("delete_launchpad_item").handler(user(), { client: "campfire", item: "custom-wg" })).rejects.toThrow(/No requirement/);
    expect(s.calls).toEqual([]);
  });

  it("refuses an unsafe link through the app's own schema", async () => {
    await expect(tool("update_launchpad_item").handler(user(), { client: "campfire", item: "cf-apple", link: "javascript:alert(1)" })).rejects.toThrow();
    expect(called("updateLaunchpadItem")).toEqual([]);
  });

  it("answer_launchpad_question saves by label, and saves nothing if one answer is unknown", async () => {
    await tool("answer_launchpad_question").handler(user(), { client: "campfire", answers: { "Company name": "Campfire Ltd" } });
    expect(called("saveLaunchpadAnswers")).toEqual([["saveLaunchpadAnswers", "wiki-1", { "cf-company": "Campfire Ltd" }]]);
    s.calls = [];
    await expect(
      tool("answer_launchpad_question").handler(user(), { client: "campfire", answers: { "Company name": "x", "wg-company": "y" } }),
    ).rejects.toThrow(/Nothing saved/);
    expect(s.calls).toEqual([]);
  });

  it("add_launchpad_item adds to a module by title; delete only removes added ones", async () => {
    const out = text(await tool("add_launchpad_item").handler(user(), { client: "campfire", module: "ios", label: "Push certificate" }));
    expect(called("addLaunchpadCustomItem")[0].slice(1, 3)).toEqual(["wiki-1", "ios"]);
    expect(out).toContain("iOS is switched off for them");
    await expect(tool("delete_launchpad_item").handler(user(), { client: "campfire", item: "cf-apple" })).rejects.toThrow(/comes from the template/);
    await tool("delete_launchpad_item").handler(user(), { client: "campfire", item: "Brand photos" });
    expect(called("removeLaunchpadCustomItem")).toEqual([["removeLaunchpadCustomItem", "wiki-1", "custom-cf"]]);
  });

  it("writes need 'Manage clients' and are never open to a guest", async () => {
    await expect(tool("update_launchpad_item").handler(guest, { client: "campfire", item: "cf-apple", status: "NA" })).rejects.toThrow(/Only the Gitwork team/);
    await expect(tool("add_launchpad_item").handler(developer, { client: "campfire", module: "ios", label: "x" })).rejects.toThrow(/permission/);
    expect(s.calls).toEqual([]);
  });
});

describe("Code Handover", () => {
  it("list_code_modules sends no file contents", async () => {
    const out = text(await tool("list_code_modules").handler(user(), { client: "campfire" }));
    expect(out).toContain("Campfire has 1 code module: Receiver (Master v1.0).");
    expect(out).not.toContain("xxxxx");
  });

  it("get_code_module caps a version's contents and says so", async () => {
    const r = await tool("get_code_module").handler(user(), { client: "campfire", module: "receiver", version: "v1.0" });
    const payload = JSON.parse(text(r).split("\n").slice(1).join("\n"));
    expect(payload.version.files[0]).toMatchObject({ chars: 30_000, truncated: true });
    expect(payload.version.files[0].content).toHaveLength(20_000);
    expect(text(r)).toContain("some cut short");
  });

  it("refuses another client's module and version ids", async () => {
    await expect(tool("get_code_module").handler(user(), { client: "campfire", module: "m2" })).rejects.toThrow(/No code module "m2" on Campfire/);
    await expect(tool("update_code_version").handler(user(), { client: "campfire", version: "v2", label: "hijack" })).rejects.toThrow(
      /No version "v2" on Campfire/,
    );
    await expect(tool("restore_code_version").handler(user(), { client: "campfire", version: "v2", eventId: "m2-ev" })).rejects.toThrow(
      /No version "v2" on Campfire/,
    );
    expect(s.calls).toEqual([]);
  });

  it("a developer on the client can add a version, recorded as Gitwork, not a client", async () => {
    await tool("add_code_version").handler(developer, {
      client: "campfire", module: "Receiver", label: "v1.1", files: [{ filename: "main.ino", content: "void setup(){}" }],
    });
    const [, clientId, moduleId, , actor] = called("createCodeVersion")[0];
    expect([clientId, moduleId]).toEqual(["client-1", "m1"]);
    expect(actor).toEqual({ userId: "u2", name: "Dan", isClient: false });
  });

  it("refuses a guest any Code Handover write", async () => {
    await expect(
      tool("add_code_version").handler(guest, { client: "campfire", module: "m1", label: "v9", files: [{ filename: "a", content: "b" }] }),
    ).rejects.toThrow(/Only the Gitwork team/);
    await expect(tool("set_code_lock").handler(guest, { client: "campfire", module: "m1", locked: true })).rejects.toThrow(/Only the Gitwork team/);
    expect(s.calls).toEqual([]);
  });

  it("list_code_versions marks what can be put back without sending the earlier copy", async () => {
    const out = text(await tool("list_code_versions").handler(user(), { client: "campfire", module: "Receiver" }));
    expect(out).toContain('"eventId":"m1-ev"');
    expect(out).toContain('"canRestore":true');
    expect(out).not.toContain("SECRET-OLD-COPY");
    await tool("restore_code_version").handler(user(), { client: "campfire", version: "v1", eventId: "m1-ev" });
    expect(called("restoreCodeVersion")).toEqual([["restoreCodeVersion", "client-1", "v1", "m1-ev"]]);
  });

  it("unlocking needs the typed phrase, as in the wiki", async () => {
    await expect(tool("set_code_lock").handler(user(), { client: "campfire", module: "Receiver", locked: false })).rejects.toThrow(/Unlock Code/);
    const out = text(await tool("set_code_lock").handler(user(), { client: "campfire", module: "Receiver", locked: false, confirm: "Unlock Code" }));
    expect(out).toContain("is unlocked");
  });
});

describe("get_golf_data", () => {
  it("summarises Wedge's console and carries no secrets", async () => {
    const out = text(await tool("get_golf_data").handler(user(), { client: "wedge" }));
    expect(out).toContain("Golf Data (Big Wedge Golf): All systems operational. Courses 1,204.");
    expect(out).toContain("Courses missing GPS (3)");
    expect(out).not.toMatch(/SECRET|apiKey|credentials|baseUrl|user:pw|spark/);
  });

  it("is Wedge's only", async () => {
    await expect(tool("get_golf_data").handler(user(), { client: "campfire" })).rejects.toThrow(/only on Wedge's wiki/);
  });

  it("is Gitwork's Wedge only: a `wedge` client in another business gets no console (§270)", async () => {
    await expect(tool("get_golf_data").handler(user({ workspaceId: "w-other" }), { client: "wedge" })).rejects.toThrow(/only on Wedge's wiki/);
  });
});

describe("Design System", () => {
  it("get_design_system never returns the public share token", async () => {
    const out = text(await tool("get_design_system").handler(user(), { client: "campfire" }));
    expect(out).toContain("Campfire's design system (active): Fraunces / Inter, primary #E4572E.");
    expect(out).toContain('"sharedPublicly":true');
    expect(out).not.toContain("brandtok_SECRET");
  });

  it("set_design_system validates with the app's schema, takes a JSON string, and saves", async () => {
    await expect(tool("set_design_system").handler(user(), { client: "campfire", tokens: { clientName: "Campfire" } })).rejects.toThrow();
    expect(called("saveClientDesignSystem")).toEqual([]);
    const out = text(await tool("set_design_system").handler(user(), { client: "campfire", tokens: JSON.stringify(TOKENS), status: "DRAFT" }));
    const [, clientId, input] = called("saveClientDesignSystem")[0] as [string, string, { tokens: { version: string }; status: string }];
    expect(clientId).toBe("client-1");
    expect(input.status).toBe("DRAFT");
    expect(input.tokens.version).toBe("1.0"); // the schema's default, so it really was parsed
    expect(out).not.toContain("brandtok_SECRET");
  });

  it("set_design_system needs 'Manage clients' and refuses a guest", async () => {
    await expect(tool("set_design_system").handler(developer, { client: "campfire", tokens: TOKENS })).rejects.toThrow(/permission/);
    await expect(tool("set_design_system").handler(guest, { client: "campfire", tokens: TOKENS })).rejects.toThrow(/Only the Gitwork team/);
    expect(called("saveClientDesignSystem")).toEqual([]);
  });
});
