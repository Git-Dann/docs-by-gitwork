/** A server-rendered page loads nothing for nobody, and nobody can say who they are in a header (§466). */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ default: () => ({ auth: (fn: unknown) => fn }) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers({ "user-agent": "Slackbot" })) }));
const asker = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/effective-user", () => ({ getEffectiveUserOrNull: asker, canShareDocs: vi.fn(), canUseBusinessSuite: vi.fn() }));
const loadDocumentForViewer = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/server/documents-load", () => ({ loadDocumentForViewer }));
const getPulseScan = vi.hoisted(() => vi.fn());
vi.mock("@/server/pulse", () => ({ getPulseScan, assertPulseScanAccess: vi.fn() }));
vi.mock("@/server/tasks", () => ({ assignedClientIds: vi.fn() }));
vi.mock("@/server/workspace-identity", () => ({ loadWorkspaceIdentity: vi.fn() }));
vi.mock("@/server/workspaces/scope", () => ({ requestWorkspaceId: vi.fn() }));
const db = vi.hoisted(() => ({ workspaceClient: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() }, workspace: { findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/session-client-name", () => ({ sessionClientName: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/auth/home-membership", () => ({ findSessionMembership: vi.fn() }));
vi.mock("@/components/app-shell", () => ({ AppShell: () => null }));
vi.mock("@/components/proposals/proposal-editor-layout", () => ({ ProposalEditorLayout: () => null }));
vi.mock("@/components/docs-suite/press-editor", () => ({ PressEditor: () => null }));
vi.mock("@/components/clients/wiki/wiki-workspace", () => ({ WikiWorkspace: () => null }));

const PAGES: [string, () => Promise<{ default: (p: never) => Promise<unknown> }>, object][] = [
  ["a Blocks document", () => import("@/app/(app)/app/docs/[id]/page"), { id: "d1" }],
  ["a Press document", () => import("@/app/(app)/app/docs/press/[id]/page"), { id: "d1" }],
  ["a Pulse report", () => import("@/app/(app)/app/pulse/[scanId]/report/page"), { scanId: "s1" }],
  ["a client's wiki", () => import("@/app/(app)/app/portal/[slug]/wiki/page"), { slug: "acme" }],
  ["a new scan", () => import("@/app/(app)/app/pulse/new/page"), {}],
];

beforeEach(() => vi.clearAllMocks());

describe("server-rendered pages with nobody signed in", () => {
  it.each(PAGES)("%s loads nothing", async (_name, load, params) => {
    asker.mockResolvedValue(null);
    await (await load()).default({ params: Promise.resolve(params) } as never);
    for (const read of [loadDocumentForViewer, getPulseScan, db.workspaceClient.findUnique, db.workspaceClient.findFirst, db.workspaceClient.findMany, db.workspace.findFirst]) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it("a signed-in person still gets their document", async () => {
    const me = { id: "u1", workspaceId: "w1" };
    asker.mockResolvedValue(me);
    await (await PAGES[0][1]()).default({ params: Promise.resolve({ id: "d1" }) } as never);
    expect(loadDocumentForViewer).toHaveBeenCalledWith(me, "d1");
  });

  it("no page under /app resolves its own caller another way", () => {
    const root = join(process.cwd(), "src/app/(app)");
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((f) => /getEffectiveUserOrNull|workspaceIdForRequest/.test(readFileSync(join(root, f), "utf8")))).toEqual([]);
  });
});

describe("identity headers sent from outside", () => {
  const call = async (path: string, ua = "Slackbot") => {
    const { default: middleware } = await import("@/middleware");
    const req = new NextRequest(`http://localhost${path}`, {
      headers: { host: "localhost", "user-agent": ua, "x-foundry-user-id": "u9", "x-foundry-user-email": "a@b.c", "x-foundry-user-role": "ADMIN", "x-foundry-user-workspace": "w9" },
    });
    return (await (middleware as unknown as (r: NextRequest) => Promise<Response>)(req)).headers;
  };
  it.each(["/app/docs/d1", "/docs/some-token", "/scan/abc"])("are dropped on %s", async (path) => {
    const sent = await call(path);
    const kept = sent.get("x-middleware-override-headers") ?? "";
    expect(kept).toContain("user-agent");
    expect(kept).not.toContain("x-foundry-user");
  });
});
