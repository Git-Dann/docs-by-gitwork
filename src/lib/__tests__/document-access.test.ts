/**
 * Docs visibility (§277): who sees a document, who may change that, and what the card says.
 * The query half (`documentVisibleWhere`) and the in-memory half (`rowVisibleTo`) must agree, so
 * both are run over the same table of cases.
 */
import { describe, expect, it } from "vitest";
import {
  canManageDocumentAccess,
  dispatchDocumentWhere,
  documentAccessFor,
  documentVisibleWhere,
  rowVisibleTo,
  seesEveryDocument,
  visibilityLabel,
  type DocsViewer,
} from "@/lib/document-access";
import type { DocumentVisibility } from "@/types/proposal";

const dev: DocsViewer = { id: "u-dev", workspaceId: "w1", role: "DEVELOPER" };
const staff: DocsViewer = { id: "u-staff", workspaceId: "w1", role: "STAFF" };
const admin: DocsViewer = { id: "u-admin", workspaceId: "w1", role: "ADMIN" };
const superAdmin: DocsViewer = { id: "u-super", workspaceId: "w1", role: "SUPER_ADMIN" };

type Row = { ownerId: string; visibility: DocumentVisibility; members: Array<{ userId: string }> };

/** Prisma's `where` for one row: just enough of it to check the query against the rule. */
function whereMatches(where: Record<string, unknown>, row: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === "OR") return (value as Record<string, unknown>[]).some((w) => whereMatches(w, row));
    if (key === "members") {
      const userId = (value as { some: { userId: string } }).some.userId;
      return row.members.some((m) => m.userId === userId);
    }
    return (row as unknown as Record<string, unknown>)[key] === value;
  });
}

const CASES: Array<{ name: string; viewer: DocsViewer; row: Row; sees: boolean }> = [
  { name: "the owner sees their private doc", viewer: dev, row: { ownerId: "u-dev", visibility: "PRIVATE", members: [] }, sees: true },
  { name: "nobody else sees a private doc", viewer: dev, row: { ownerId: "u-x", visibility: "PRIVATE", members: [] }, sees: false },
  { name: "a staff member doesn't either", viewer: staff, row: { ownerId: "u-x", visibility: "PRIVATE", members: [] }, sees: false },
  { name: "everyone sees a WORKSPACE doc", viewer: dev, row: { ownerId: "u-x", visibility: "WORKSPACE", members: [] }, sees: true },
  { name: "a named person sees a SHARED doc", viewer: dev, row: { ownerId: "u-x", visibility: "SHARED", members: [{ userId: "u-dev" }] }, sees: true },
  { name: "an unnamed person does not", viewer: dev, row: { ownerId: "u-x", visibility: "SHARED", members: [{ userId: "u-other" }] }, sees: false },
  {
    name: "a member row left over from SHARED gives nothing once it is PRIVATE",
    viewer: dev,
    row: { ownerId: "u-x", visibility: "PRIVATE", members: [{ userId: "u-dev" }] },
    sees: false,
  },
  { name: "an Admin sees anyone's private doc", viewer: admin, row: { ownerId: "u-x", visibility: "PRIVATE", members: [] }, sees: true },
  { name: "a Super Admin does too", viewer: superAdmin, row: { ownerId: "u-x", visibility: "PRIVATE", members: [] }, sees: true },
  { name: "the API key (null) sees everything", viewer: null, row: { ownerId: "u-x", visibility: "PRIVATE", members: [] }, sees: true },
];

describe("who sees a document", () => {
  for (const c of CASES) {
    it(c.name, () => {
      expect(rowVisibleTo(c.viewer, c.row)).toBe(c.sees);
      expect(whereMatches(documentVisibleWhere(c.viewer) as Record<string, unknown>, c.row)).toBe(c.sees);
    });
  }

  it("Admins, Super Admins and the API key see every document; nobody below Admin does", () => {
    expect([dev, staff, admin, superAdmin, null].map(seesEveryDocument)).toEqual([false, false, true, true, true]);
  });

  it("adds no filter for someone who sees everything, so it can always be ANDed in", () => {
    expect(documentVisibleWhere(admin)).toEqual({});
    expect(documentVisibleWhere(null)).toEqual({});
  });
});

describe("who may change visibility, archive or delete", () => {
  it("the owner and admins; not someone it is shared with", () => {
    expect(canManageDocumentAccess(dev, "u-dev")).toBe(true);
    expect(canManageDocumentAccess(dev, "u-x")).toBe(false);
    expect(canManageDocumentAccess(admin, "u-x")).toBe(true);
    expect(canManageDocumentAccess(null, "u-x")).toBe(true);
  });
});

describe("Dispatch", () => {
  it("answers a DM with what the asker sees, and a channel with only 'everyone' docs", () => {
    expect(dispatchDocumentWhere(dev, false)).toEqual(documentVisibleWhere(dev));
    expect(dispatchDocumentWhere(dev, true)).toEqual({ visibility: "WORKSPACE" });
    // An admin sees everything in a DM, but a channel is read by people who don't.
    expect(dispatchDocumentWhere(admin, true)).toEqual({ visibility: "WORKSPACE" });
  });
});

describe("how the viewer comes to see it, and the label", () => {
  it("owner beats everything; admin is only when nothing else applies", () => {
    expect(documentAccessFor("u1", { ownerId: "u1", visibility: "PRIVATE", sharedWithViewer: false })).toBe("owner");
    expect(documentAccessFor("u1", { ownerId: "u2", visibility: "WORKSPACE", sharedWithViewer: false })).toBe("workspace");
    expect(documentAccessFor("u1", { ownerId: "u2", visibility: "SHARED", sharedWithViewer: true })).toBe("shared");
    expect(documentAccessFor("u1", { ownerId: "u2", visibility: "SHARED", sharedWithViewer: false })).toBe("admin");
    expect(documentAccessFor("u1", { ownerId: "u2", visibility: "PRIVATE", sharedWithViewer: false })).toBe("admin");
  });

  it("says who can see it in a few words", () => {
    expect(visibilityLabel({ visibility: "WORKSPACE" })).toBe("Everyone");
    expect(visibilityLabel({ visibility: "SHARED", sharedWithCount: 2 })).toBe("Shared with 2");
    expect(visibilityLabel({ visibility: "PRIVATE", access: "owner" })).toBe("Only you");
    expect(visibilityLabel({ visibility: "PRIVATE", access: "admin", ownerName: "Harry Brown" })).toBe("Only Harry");
    expect(visibilityLabel({ visibility: "PRIVATE", access: "admin", ownerName: null })).toBe("Private");
  });
});
