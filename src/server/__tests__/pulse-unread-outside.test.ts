// The places outside Pulse that read a scan's score: a badge on a client's site, Dispatch, and the
// free scanner's result.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({ scan: {} as Record<string, unknown>, lite: {} as Record<string, unknown> }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidateTag: vi.fn() }));
vi.mock("@/server/pulse-embed-workspace", () => ({ getPulseEmbedWorkspaceConfig: async () => ({ freeCheckKeys: null }) }));
vi.mock("@/server/pulse-findings", () => ({ getFindingStates: async () => ({ states: [], tasks: [] }) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pulseScan: { findUnique: async () => db.scan, findUniqueOrThrow: async () => db.scan, findMany: async () => [db.scan] },
    pulseLiteScan: { findUnique: async () => db.lite },
  },
}));

import { GET as badge } from "@/app/api/badge/pulse/[token]/route";
import { GET as freeResult } from "@/app/api/public/pulse/scan/[id]/route";
import { PULSE_TOOLS } from "@/server/dispatch/assistant/tools-pulse";

const check = (status: string) => ({ checkKey: "target_content_accessible", label: "Readable", category: "Security", status, detail: null, evidence: null });
const scan = (status: string) => ({ id: "s", projectName: "Harbour", inputUrl: "https://harbour.test", inputGithubRepo: null, createdAt: new Date("2026-12-01"), healthScore: 0, scoreBreakdown: null, checks: [check(status)] });

beforeEach(() => {
  db.scan = scan("INCONCLUSIVE");
  db.lite = { id: "l", status: "COMPLETED", targetUrl: "https://harbour.test", healthScore: 0, techStack: [], checks: [check("INCONCLUSIVE")], emailCaptured: false, errorMessage: null };
});

describe("a scan stored as 0 because it never opened", () => {
  const getBadge = () => badge(new NextRequest("https://x.test/api/badge/pulse/tok"), { params: Promise.resolve({ token: "tok" }) });
  it("has no badge, and a real 0 has one", async () => {
    expect((await getBadge()).status).toBe(404);
    db.scan = scan("PASS");
    expect((await getBadge()).status).toBe(200);
  });

  it("is told to Dispatch in words, not as 0/100", async () => {
    const ask = async () => ((await PULSE_TOOLS[0].run({ user: { id: "u", role: "ADMIN", permissions: ["pulse", "seeAllClients"], workspaceId: "w" }, client: { id: "c", name: "Harbour" } } as never, {} as never, { conversationId: "c", imagesLeft: 0 } as never)) as { text: string }).text;
    const text = await ask();
    expect(text).toContain("couldn't open this site");
    expect(text).not.toContain("/100");
    db.scan = scan("PASS");
    expect(await ask()).toContain("Score 0/100");
  });

  it("gives the free scanner no score, and says it wasn't opened", async () => {
    const get = async () => (await freeResult(new NextRequest("https://x.test"), { params: Promise.resolve({ id: "l" }) })).json();
    const body = await get();
    const view = body.data ?? body;
    expect(JSON.stringify(view)).toContain('"unread":true');
    expect(JSON.stringify(view)).toContain('"healthScore":null');
    db.lite.checks = [check("PASS")];
    expect(JSON.stringify(await get())).toContain('"unread":false');
  });
});
