import { beforeEach, describe, expect, it, vi } from "vitest";

// Studio templates saved in Foundry (§292): the shape check, the name, and the walls around them
// (the studio permission, the caller's workspace, the client's access).

const db = vi.hoisted(() => ({
  studioTemplate: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
  workspaceClient: { findFirst: vi.fn(), findUnique: vi.fn() },
  user: { findMany: vi.fn(), findUnique: vi.fn() },
}));
const access = vi.hoisted(() => ({ studio: true, assertClientAccess: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: access.assertClientAccess }));
// The real module pulls in next-auth; only these three are used here.
vi.mock("@/server/auth/effective-user", () => ({
  canUseStudio: () => access.studio,
  ForbiddenError: class ForbiddenError extends Error {},
  NotFoundError: class NotFoundError extends Error {},
}));

import {
  MAX_TEMPLATE_DOC_BYTES,
  cleanTemplateName,
  createStudioTemplate,
  deleteStudioTemplate,
  listStudioTemplates,
  parseKind,
  StudioDesignConflictError,
  updateStudioTemplate,
  validateTemplateDoc,
} from "@/server/studio-templates";
import type { EffectiveUser } from "@/server/auth/effective-user";

const user = { id: "u1", workspaceId: "ws1", name: "Harry", email: "h@example.com" } as unknown as EffectiveUser;
const doc = { sizeId: "ig-square", background: { kind: "solid", color: "#fff" }, layers: [] };

beforeEach(() => {
  vi.clearAllMocks();
  access.studio = true;
  access.assertClientAccess.mockResolvedValue(undefined);
  db.user.findMany.mockResolvedValue([]);
});

describe("validateTemplateDoc", () => {
  it("accepts a canvas", () => expect(validateTemplateDoc(doc)).toBeNull());
  it("refuses something that isn't a canvas", () => {
    expect(validateTemplateDoc(null)).toMatch(/no canvas/);
    expect(validateTemplateDoc([])).toMatch(/no canvas/);
    expect(validateTemplateDoc({ sizeId: "x", layers: "nope", background: {} })).toMatch(/isn't a Studio canvas/);
    expect(validateTemplateDoc({ layers: [], background: {} })).toMatch(/isn't a Studio canvas/);
  });
  it("refuses a canvas over the size limit, and says how big it is", () => {
    const big = { ...doc, layers: [{ src: "x".repeat(MAX_TEMPLATE_DOC_BYTES) }] };
    expect(validateTemplateDoc(big)).toMatch(/8\.0MB, over the 8MB limit/);
  });
});

describe("kinds (§296)", () => {
  it("reads a kind, defaulting to canvas, and refuses an unknown one with a 400", () => {
    expect(parseKind(undefined)).toBe("canvas");
    expect(parseKind("")).toBe("canvas");
    expect(parseKind("icons")).toBe("icons");
    expect(() => parseKind("deck")).toThrow(expect.objectContaining({ status: 400 }));
  });
  it("only asks a canvas to look like a canvas; other kinds need an object", () => {
    expect(validateTemplateDoc({ scenes: [] }, "screenshots")).toBeNull();
    expect(validateTemplateDoc({ scenes: [] }, "canvas")).toMatch(/isn't a Studio canvas/);
    expect(validateTemplateDoc([], "icons")).toMatch(/nothing to save/);
  });
  it("lists and saves under the kind asked for", async () => {
    db.studioTemplate.findMany.mockResolvedValue([]);
    await listStudioTemplates(user, null, "icons");
    expect(db.studioTemplate.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "ws1", clientId: null, kind: "icons" });
    db.studioTemplate.create.mockImplementation(async ({ data }) => ({ id: "t1", createdAt: new Date(), ...data }));
    await createStudioTemplate(user, { clientSlug: null, name: "Set", doc: { light: {} }, kind: "icons" });
    expect(db.studioTemplate.create.mock.calls[0][0].data).toMatchObject({ kind: "icons" });
  });
});

describe("cleanTemplateName", () => {
  it("trims, defaults and caps", () => {
    expect(cleanTemplateName("  Launch post ")).toBe("Launch post");
    expect(cleanTemplateName("   ")).toBe("Untitled template");
    expect(cleanTemplateName(42)).toBe("Untitled template");
    expect(cleanTemplateName("a".repeat(500))).toHaveLength(120);
  });
});

describe("the walls", () => {
  it("needs the studio permission", async () => {
    access.studio = false;
    await expect(listStudioTemplates(user, null)).rejects.toThrow(/Studio permission/);
    await expect(createStudioTemplate(user, { clientSlug: null, name: "x", doc })).rejects.toThrow(/Studio permission/);
    expect(db.studioTemplate.findMany).not.toHaveBeenCalled();
    expect(db.studioTemplate.create).not.toHaveBeenCalled();
  });

  it("lists only the caller's workspace, for the house brand or one client", async () => {
    db.studioTemplate.findMany.mockResolvedValue([]);
    await listStudioTemplates(user, null);
    expect(db.studioTemplate.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "ws1", clientId: null, kind: "canvas" });

    db.workspaceClient.findFirst.mockResolvedValue({ id: "c1" });
    await listStudioTemplates(user, "acme");
    expect(db.workspaceClient.findFirst.mock.calls[0][0].where).toEqual({ workspaceId: "ws1", slug: "acme" });
    expect(access.assertClientAccess).toHaveBeenCalledWith(user, "c1");
    expect(db.studioTemplate.findMany.mock.calls[1][0].where).toEqual({ workspaceId: "ws1", clientId: "c1", kind: "canvas" });
  });

  it("a client the caller can't reach is refused before anything is read", async () => {
    db.workspaceClient.findFirst.mockResolvedValue({ id: "c1" });
    access.assertClientAccess.mockRejectedValue(new Error("Forbidden"));
    await expect(listStudioTemplates(user, "acme")).rejects.toThrow("Forbidden");
    expect(db.studioTemplate.findMany).not.toHaveBeenCalled();
  });

  it("a client slug from another workspace is not found", async () => {
    db.workspaceClient.findFirst.mockResolvedValue(null);
    await expect(createStudioTemplate(user, { clientSlug: "theirs", name: "x", doc })).rejects.toThrow(/Client not found/);
  });

  it("a bad canvas is a 400 and nothing is written", async () => {
    await expect(createStudioTemplate(user, { clientSlug: null, name: "x", doc: { nope: 1 } })).rejects.toMatchObject({ status: 400 });
    expect(db.studioTemplate.create).not.toHaveBeenCalled();
  });

  it("saves into the caller's workspace, keeping a moved template's date", async () => {
    const when = Date.UTC(2026, 10, 1);
    db.studioTemplate.create.mockImplementation(async ({ data }) => ({ id: "t1", createdAt: data.createdAt ?? new Date(), ...data }));
    const t = await createStudioTemplate(user, { clientSlug: null, name: " Post ", doc, createdAt: when });
    const data = db.studioTemplate.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ workspaceId: "ws1", clientId: null, name: "Post", createdById: "u1" });
    expect(t.createdAt).toBe(new Date(when).toISOString());
    expect(t.createdByName).toBe("Harry");
  });

  it("deleting another workspace's template is a 404, and nothing is deleted", async () => {
    db.studioTemplate.findFirst.mockResolvedValue(null);
    await expect(deleteStudioTemplate(user, "t-other")).rejects.toThrow(/Template not found/);
    expect(db.studioTemplate.findFirst.mock.calls[0][0].where).toEqual({ id: "t-other", workspaceId: "ws1" });
    expect(db.studioTemplate.delete).not.toHaveBeenCalled();
  });
});

describe("updateStudioTemplate with ifUpdatedAt (§430)", () => {
  const at = "2026-12-22T10:00:00.000Z";
  const row = { id: "t1", name: "A", kind: "canvas", doc, clientId: null, createdById: null, createdAt: new Date(at), updatedAt: new Date(at) };

  beforeEach(() => {
    db.studioTemplate.findFirst.mockResolvedValue({ id: "t1", clientId: null });
    db.studioTemplate.findUniqueOrThrow.mockResolvedValue(row);
  });

  it("writes only where the row is still at the version read", async () => {
    db.studioTemplate.updateMany.mockResolvedValue({ count: 1 });
    await updateStudioTemplate(user, "t1", { doc, ifUpdatedAt: at });
    expect(db.studioTemplate.updateMany.mock.calls[0][0].where).toEqual({ id: "t1", workspaceId: "ws1", updatedAt: new Date(at) });
    expect(db.studioTemplate.update).not.toHaveBeenCalled();
  });

  it("refuses when someone saved in between", async () => {
    db.studioTemplate.updateMany.mockResolvedValue({ count: 0 });
    await expect(updateStudioTemplate(user, "t1", { doc, ifUpdatedAt: at })).rejects.toBeInstanceOf(StudioDesignConflictError);
  });
});
