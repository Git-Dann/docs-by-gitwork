/**
 * §430: a LEAD opens only for a Super Admin by slug, as in GET /api/clients. Before, any Portal
 * user holding a lead's slug could read it, its touchpoints and its CRM state.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const s = vi.hoisted(() => ({ hidden: false, loaded: [] as string[] }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/auth/effective-user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/effective-user")>()),
  getEffectiveUserOrNull: async () => ({ id: "u1", workspaceId: "ws1", role: "ADMIN", permissions: [] }),
}));
vi.mock("@/server/client-assignments", () => ({ assertClientAccessBySlug: async () => undefined }));
vi.mock("@/server/workspaces/scope", () => ({
  requestWorkspaceId: async () => "ws1",
  workspaceIdForRequest: async () => "ws1",
}));
vi.mock("@/server/clients", () => ({
  isLeadHiddenFrom: async () => s.hidden,
  getDerivedClientDetail: async () => {
    s.loaded.push("detail");
    return { client: { id: "lead1", status: "LEAD" } };
  },
  listClientTouchpoints: async () => {
    s.loaded.push("touchpoints");
    return [];
  },
  addClientTouchpoint: vi.fn(),
  deleteClientRecord: vi.fn(),
  updateClientRecord: vi.fn(),
}));
vi.mock("@/server/crm/service", () => ({
  getLeadCrmStatus: async () => {
    s.loaded.push("crm");
    return {};
  },
  updateLeadCrmSettings: vi.fn(),
}));

import { GET as getClient } from "@/app/api/clients/[slug]/route";
import { GET as getTouchpoints } from "@/app/api/clients/[slug]/touchpoints/route";
import { GET as getCrm } from "@/app/api/clients/[slug]/crm/route";

const req = () => new NextRequest("http://localhost/api/clients/big-prospect");
const ctx = { params: Promise.resolve({ slug: "big-prospect" }) };

beforeEach(() => {
  s.loaded = [];
});

describe("a lead's slug opens nothing for a non-Super-Admin (§430)", () => {
  it("the detail, touchpoints and CRM routes 404 without loading anything", async () => {
    s.hidden = true;
    expect((await getClient(req(), ctx)).status).toBe(404);
    expect((await getTouchpoints(req(), ctx)).status).toBe(404);
    expect((await getCrm(req(), ctx)).status).toBe(404);
    expect(s.loaded).toEqual([]);
  });

  it("a client the viewer may open still loads", async () => {
    s.hidden = false;
    expect((await getClient(req(), ctx)).status).toBe(200);
    expect((await getTouchpoints(req(), ctx)).status).toBe(200);
    expect((await getCrm(req(), ctx)).status).toBe(200);
    expect(s.loaded).toEqual(["detail", "touchpoints", "crm"]);
  });
});
