import { describe, expect, it, vi } from "vitest";

// A chat about the whole company, not one client (§346): Admins and Super Admins only, stored with
// no client, and only the tools that don't work on one client run in it.
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
import { COMPANY_CLIENT_ID, COMPANY_SLUG, COMPANY_TOOLS, COMPANY_TOOL_REFUSAL, isCompanyChat } from "@/lib/dispatch/company";
import { chatContext } from "@/lib/dispatch/prompt";
import { buildBrief } from "@/lib/dispatch/brief";
import { DISPATCH_TOOLS, runTool } from "../tools";
import type { DispatchScope } from "../scope";

const companyScope = {
  user: { id: "u1", workspaceId: "w1", role: "ADMIN", permissions: [] },
  client: { id: COMPANY_CLIENT_ID, name: "Gitwork", slug: "" },
  company: true,
  surface: "web",
  canSeeMoney: false,
  isAdmin: true,
  documentTypes: [],
} as unknown as DispatchScope;

describe("a whole-company chat", () => {
  it("is stored with no client, under a slug no client can have", () => {
    expect(isCompanyChat("")).toBe(true);
    expect(isCompanyChat("c1")).toBe(false);
    expect(isCompanyChat(null)).toBe(false);
    expect(COMPANY_SLUG).toMatch(/^_/);
  });

  it("allows only tools that exist, and never switch_client", () => {
    const names = new Set(DISPATCH_TOOLS.map((t) => t.name));
    for (const name of COMPANY_TOOLS) expect(names.has(name), name).toBe(true);
    expect(COMPANY_TOOLS.has("switch_client")).toBe(false);
    expect(COMPANY_TOOLS.has("client_tasks")).toBe(false);
  });

  it("refuses a one-client tool instead of running it", async () => {
    const out = await runTool(companyScope, "switch_client", { client: "wedge" }, { conversationId: "c1", imagesLeft: 0 } as never);
    expect(out).toEqual({ text: COMPANY_TOOL_REFUSAL, isError: true });
  });

  it("tells the model there is no client, so nothing is filed under one", () => {
    const text = chatContext({
      askerName: "Sam",
      clientName: "Gitwork",
      company: true,
      now: new Date("2026-12-14T10:00:00Z"),
    } as never);
    expect(text).toContain("Current client: none");
    expect(text).toContain("Gitwork as a whole");
  });
});

describe("openScope and the role check", () => {
  it("only Admins and Super Admins can open the whole company", async () => {
    vi.resetModules();
    vi.doUnmock("../scope");
    vi.doMock("@/lib/prisma", () => ({ prisma: { workspace: { findUnique: vi.fn(async () => ({ name: "Gitwork" })) } } }));
    vi.doMock("@/server/auth/effective-user", () => ({
      ForbiddenError: class extends Error {},
      canViewCosts: () => false,
      canViewRates: () => false,
      canViewClientFinancials: () => false,
    }));
    const { openScope, assertStillAllowed } = await import("../scope");
    const perms = ["dispatch.use", "clients"];
    const admin = { id: "a", workspaceId: "w1", role: "ADMIN", permissions: perms } as never;
    const dev = { id: "d", workspaceId: "w1", role: "DEVELOPER", permissions: perms } as never;
    const scope = await openScope(admin, { slug: COMPANY_SLUG }, "web");
    expect(scope.company).toBe(true);
    expect(scope.client).toEqual({ id: "", name: "Gitwork", slug: "" });
    await expect(openScope(dev, { slug: COMPANY_SLUG }, "web")).rejects.toThrow(/Only Admins/);
    await expect(openScope(dev, { id: COMPANY_CLIENT_ID }, "web")).rejects.toThrow(/Only Admins/);
    await expect(assertStillAllowed(dev, COMPANY_CLIENT_ID)).rejects.toThrow(/Only Admins/);
    await expect(assertStillAllowed(admin, COMPANY_CLIENT_ID)).resolves.toBeUndefined();
  });
});

describe("the brief's tasks keep their own client", () => {
  it("so a whole-company brief links each task to its own board", () => {
    const brief = buildBrief({
      now: new Date("2026-12-14T10:00:00Z"),
      clientName: "Gitwork",
      isAdmin: true,
      open: [
        {
          id: "t1",
          title: "Late one",
          status: "IN_PROGRESS",
          dueDate: "2026-12-01",
          startedAt: null,
          createdAt: "2026-11-01T00:00:00Z",
          assignees: ["Sam"],
          mine: true,
          flagged: false,
          blocked: false,
          subtaskCount: 0,
          subtaskDoneCount: 0,
          release: null,
          clientSlug: "wedge",
        },
      ],
      doneThisWeek: [],
      releases: [],
      focus: null,
    });
    expect(brief.needsYou[0]?.clientSlug).toBe("wedge");
  });
});
