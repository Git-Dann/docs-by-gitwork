import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ role: "DEVELOPER" as string | null }));
const store = vi.hoisted(() => ({
  listHandbookArticles: vi.fn(async () => []),
  listHandbookCategories: vi.fn(async () => []),
  getHandbookArticle: vi.fn(async () => ({ id: "a1" })),
  recordHandbookView: vi.fn(),
  createHandbookArticle: vi.fn(async () => ({ id: "a1" })),
  updateHandbookArticle: vi.fn(async () => ({ id: "a1" })),
  deleteHandbookArticle: vi.fn(async () => true),
}));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/handbook", () => store);
vi.mock("@/server/workspaces/scope", () => ({ workspaceIdForRequest: async () => "w" }));
vi.mock("@/server/auth/effective-user", async (original) => ({
  ...(await original<typeof import("@/server/auth/effective-user")>()),
  getEffectiveUserOrNull: async () => (who.role ? { id: "u", role: who.role, permissions: [] } : null),
}));

import { GET as list, POST } from "@/app/api/handbook/route";
import { DELETE, GET as read, PATCH } from "@/app/api/handbook/[id]/route";

/** Everyone inside the business reads the Handbook; Admins write it and see drafts (§487). */
const req = (method = "GET", body?: unknown) =>
  new NextRequest("http://x/api/handbook", { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const at = { params: Promise.resolve({ id: "a1" }) };

beforeEach(() => vi.clearAllMocks());

describe("the Handbook API", () => {
  it.each(["DEVELOPER", "STAFF"])("a %s reads what's published and writes nothing", async (role) => {
    who.role = role;
    expect((await list(req())).status).toBe(200);
    expect(store.listHandbookArticles).toHaveBeenCalledWith("w", expect.objectContaining({ publishedOnly: true }));
    expect(store.listHandbookCategories).toHaveBeenCalledWith("w", { publishedOnly: true });
    expect((await read(req(), at)).status).toBe(200);
    expect(store.getHandbookArticle).toHaveBeenCalledWith("w", "a1", { publishedOnly: true });
    expect((await POST(req("POST", { title: "x" }))).status).toBe(403);
    expect((await PATCH(req("PATCH", { title: "x" }), at)).status).toBe(403);
    expect((await DELETE(req("DELETE"), at)).status).toBe(403);
    expect(store.createHandbookArticle).not.toHaveBeenCalled();
    expect(store.updateHandbookArticle).not.toHaveBeenCalled();
    expect(store.deleteHandbookArticle).not.toHaveBeenCalled();
  });

  it("a guest gets nothing", async () => {
    who.role = "GUEST";
    expect((await list(req())).status).toBe(403);
    expect((await read(req(), at)).status).toBe(403);
  });

  it("an Admin sees drafts too, and writes", async () => {
    who.role = "ADMIN";
    await list(req());
    expect(store.listHandbookArticles).toHaveBeenCalledWith("w", expect.objectContaining({ publishedOnly: false }));
    expect((await PATCH(req("PATCH", { title: "x" }), at)).status).toBe(200);
  });
});
