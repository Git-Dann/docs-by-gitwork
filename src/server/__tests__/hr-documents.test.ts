/**
 * HR documents on the server (src/server/hr/documents.ts) against a mocked database: files
 * are checked by their contents, a person's own upload waits for HR, opens by others are
 * logged, and only HR deletes. HR replaces a file and the old one is kept (§403).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  records: [] as Array<Record<string, unknown>>,
  docs: [] as Array<Record<string, unknown>>,
  logs: [] as Array<Record<string, unknown>>,
  versions: [] as Array<Record<string, unknown>>,
  settings: { selfUploadTypes: ["PHOTO_ID"], driveEnabled: false } as unknown,
  seq: 0,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => fn() }));
vi.mock("@/server/blob-storage", () => ({
  placeUpload: vi.fn(async (_ns: string, u: { bytes: Uint8Array }) => ({ storageKey: null, bytes: u.bytes, thumb: null })),
  readStoredUpload: vi.fn(async (row: { bytes: Uint8Array | null }) => (row.bytes ? Buffer.from(row.bytes) : null)),
  deleteStoredUpload: vi.fn(async () => undefined),
}));
vi.mock("@/server/hr/documents-drive", () => ({ copyDocumentToDrive: vi.fn(async () => undefined), trashDriveCopy: vi.fn(async () => undefined) }));

const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
  Object.entries(where).every(
    ([k, v]) => v === undefined || (v && typeof v === "object" && "in" in v ? (v.in as unknown[]).includes(row[k]) : row[k] === v),
  );

vi.mock("@/lib/prisma", () => ({
  prisma: {
    candidate: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.records.find((r) => matches(r, where)) ?? null),
    },
    workspace: { findUnique: vi.fn(async () => ({ hrDocumentSettings: db.settings })) },
    staffDocument: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.docs.filter((d) => matches(d, where))),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.docs.find((d) => matches(d, where)) ?? null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `d${++db.seq}`, createdAt: new Date(), link: null, note: null, driveFileId: null, driveError: null, expiresOn: null, ...data };
        db.docs.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = db.docs.find((d) => d.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        db.docs = db.docs.filter((d) => d.id !== where.id);
      }),
    },
    staffDocumentVersion: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> & { documentId?: unknown } }) => {
        const ids = typeof where.documentId === "object" && where.documentId ? (where.documentId as { in: string[] }).in : [where.documentId];
        return db.versions.filter((v) => v.workspaceId === where.workspaceId && ids.includes(v.documentId as string));
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.versions.find((v) => matches(v, where)) ?? null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        db.versions.push({ id: `v${++db.seq}`, replacedAt: new Date(Date.UTC(2026, 11, db.versions.length + 1)), ...data });
      }),
    },
    user: { findMany: vi.fn(async () => [{ id: "u-viewer", name: "Siân Woolridge", email: "s@gitwork.co.uk" }]) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn((await import("@/lib/prisma")).prisma)),
    hrAccessLog: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => db.logs.push(data)) },
  },
}));

import { addDocumentFile, addDocumentLink, deleteDocument, listDocuments, openDocument, replaceDocumentFile } from "@/server/hr/documents";
import { deleteStoredUpload } from "@/server/blob-storage";
import type { EffectiveUser } from "@/server/auth/effective-user";

const PDF = new TextEncoder().encode("%PDF-1.7 fake but well-formed enough for the sniff");
const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u-viewer",
  email: "v@gitwork.co.uk",
  name: "Viewer",
  avatarUrl: null,
  role: "STAFF",
  permissions: ["codeclear"],
  workspaceId: "w1",
  membershipId: "m-viewer",
  ...over,
});
const hr = () => user({ permissions: ["codeclear", "hr.manage"] });
const self = () => user({ id: "u-dev", membershipId: "m-dev", permissions: [] });

beforeEach(() => {
  db.records = [{ id: "r-dev", workspaceId: "w1", memberId: "m-dev", managerId: null, employmentType: "CONTRACTOR" }];
  db.docs = [];
  db.logs = [];
  db.versions = [];
  db.seq = 0;
  db.settings = { selfUploadTypes: ["PHOTO_ID"], driveEnabled: false };
});

const file = (bytes = PDF, name = "id.pdf") => ({ name, size: bytes.byteLength, bytes });

describe("listDocuments", () => {
  it("shows a colleague nothing, not even the required list", async () => {
    db.docs.push({ id: "d0", workspaceId: "w1", recordId: "r-dev", type: "NDA", title: "NDA", status: "ON_FILE", visibility: "PERSON_HR", createdAt: new Date(), expiresOn: null, filename: "nda.pdf", size: 1, uploadedBySelf: false });
    const view = await listDocuments(user(), "r-dev", "2026-10-30");
    expect(view.documents).toEqual([]);
    expect(view.required).toEqual([]);
    expect(view.uploadTypes).toEqual([]);
  });

  it("shows the person their required list", async () => {
    const view = await listDocuments(self(), "r-dev", "2026-10-30");
    expect(view.required.map((r) => r.type)).toEqual(["NDA", "PHOTO_ID"]);
    expect(view.uploadTypes).toEqual(["PHOTO_ID"]);
  });
});

describe("addDocumentFile", () => {
  it("refuses a file whose contents aren't what its name says", async () => {
    const fake = new TextEncoder().encode("<html>not a pdf</html>");
    await expect(addDocumentFile(hr(), "r-dev", file(fake), { type: "NDA" })).rejects.toMatchObject({ status: 400 });
    expect(db.docs).toHaveLength(0);
  });

  it("refuses a type HR hasn't allowed the person to add", async () => {
    await expect(addDocumentFile(self(), "r-dev", file(), { type: "NDA" })).rejects.toMatchObject({ status: 403 });
  });

  it("holds the person's own upload for HR to check, and logs it", async () => {
    const doc = await addDocumentFile(self(), "r-dev", file(), { type: "PHOTO_ID" });
    expect(doc.status).toBe("TO_CHECK");
    expect(db.logs).toEqual([expect.objectContaining({ action: "ADD_DOCUMENT" })]);
  });

  it("fills HR's request rather than adding a second row", async () => {
    db.docs.push({ id: "req", workspaceId: "w1", recordId: "r-dev", type: "NDA", title: "NDA", status: "REQUESTED", visibility: "PERSON_HR", createdAt: new Date(), uploadedBySelf: false });
    const doc = await addDocumentFile(self(), "r-dev", file(), { type: "NDA" });
    expect(doc.id).toBe("req");
    expect(db.docs).toHaveLength(1);
  });

  it("lets the person answer a document sent back, keeping the file HR refused", async () => {
    db.docs.push({ id: "sent-back", workspaceId: "w1", recordId: "r-dev", type: "NDA", title: "NDA", status: "REJECTED", note: "Not signed", visibility: "PERSON_HR", createdAt: new Date(), filename: "unsigned.pdf", mime: "application/pdf", size: 1, bytes: PDF, storageKey: null, uploadedById: "u-dev", uploadedBySelf: true });
    expect((await listDocuments(self(), "r-dev", "2026-10-30")).uploadTypes).toContain("NDA");
    const doc = await addDocumentFile(self(), "r-dev", file(PDF, "signed.pdf"), { type: "NDA" });
    expect(doc).toMatchObject({ id: "sent-back", status: "TO_CHECK", filename: "signed.pdf", note: null });
    expect(db.docs).toHaveLength(1);
    expect(db.versions).toEqual([expect.objectContaining({ documentId: "sent-back", filename: "unsigned.pdf" })]);
  });

  it("closes the request when HR adds the document themselves, as a file or a link", async () => {
    const asked = { workspaceId: "w1", recordId: "r-dev", status: "REQUESTED", visibility: "PERSON_HR", createdAt: new Date(), uploadedBySelf: false };
    db.docs.push({ ...asked, id: "a", type: "NDA", title: "NDA" }, { ...asked, id: "b", type: "CONTRACT", title: "Contract" });
    expect(await addDocumentFile(hr(), "r-dev", file(), { type: "NDA" })).toMatchObject({ id: "a", status: "ON_FILE" });
    expect(await addDocumentLink(hr(), "r-dev", { type: "CONTRACT", link: "https://drive.google.com/file/d/abc/view" })).toMatchObject({ id: "b", status: "ON_FILE" });
    expect(db.docs).toHaveLength(2);
    expect(db.versions).toHaveLength(0);
  });

  it("never lets HR's new file overwrite one sent back, or an Other they asked for", async () => {
    const row = { workspaceId: "w1", recordId: "r-dev", visibility: "PERSON_HR", createdAt: new Date(), uploadedBySelf: false };
    db.docs.push({ ...row, id: "r", type: "NDA", title: "NDA", status: "REJECTED", filename: "x.pdf" }, { ...row, id: "o", type: "OTHER", title: "Visa", status: "REQUESTED" });
    expect((await addDocumentFile(hr(), "r-dev", file(), { type: "NDA" })).id).not.toBe("r");
    expect((await addDocumentFile(hr(), "r-dev", file(), { type: "OTHER", title: "Bike scheme" })).id).not.toBe("o");
  });

  it("puts HR's upload on file at once", async () => {
    expect((await addDocumentFile(hr(), "r-dev", file(), { type: "NDA" })).status).toBe("ON_FILE");
  });
});

describe("openDocument and deleteDocument", () => {
  beforeEach(() => {
    db.docs.push({ id: "d1", workspaceId: "w1", recordId: "r-dev", type: "NDA", title: "NDA", status: "ON_FILE", visibility: "PERSON_HR", createdAt: new Date(), filename: "nda.pdf", mime: "application/pdf", bytes: PDF, storageKey: null, uploadedBySelf: false });
  });

  it("logs HR opening someone's document, not the person opening their own", async () => {
    await openDocument(self(), "d1");
    expect(db.logs).toHaveLength(0);
    await openDocument(hr(), "d1");
    expect(db.logs).toEqual([expect.objectContaining({ action: "DOWNLOAD_DOCUMENT", recordId: "r-dev" })]);
  });

  it("is a 404 to a colleague and from another workspace", async () => {
    await expect(openDocument(user(), "d1")).rejects.toMatchObject({ status: 404 });
    await expect(openDocument(hr() && user({ workspaceId: "w2", permissions: ["hr.manage"] }), "d1")).rejects.toMatchObject({ status: 404 });
  });

  it("lets only HR delete", async () => {
    await expect(deleteDocument(self(), "d1")).rejects.toMatchObject({ status: 403 });
    await deleteDocument(hr(), "d1");
    expect(db.docs).toHaveLength(0);
  });
});

describe("replacing a file keeps the old one (§403)", () => {
  const PDF2 = new TextEncoder().encode("%PDF-1.7 the signed version, also well-formed enough");
  beforeEach(() => {
    db.docs.push({
      id: "c1", workspaceId: "w1", recordId: "r-dev", type: "CONTRACT", title: "Contract", status: "ON_FILE", visibility: "PERSON_HR",
      createdAt: new Date(Date.UTC(2025, 0, 6)), expiresOn: null, filename: "contract-v1.pdf", mime: "application/pdf", size: PDF.byteLength,
      bytes: PDF, storageKey: "k1", uploadedById: "u-first", uploadedBySelf: false, link: null, note: null, driveFileId: null, driveError: null,
    });
  });

  it("only HR replaces, and only a file", async () => {
    await expect(replaceDocumentFile(self(), "c1", file(PDF2, "c.pdf"))).rejects.toMatchObject({ status: 403 });
    db.docs.push({ id: "lnk", workspaceId: "w1", recordId: "r-dev", type: "NDA", title: "NDA", status: "ON_FILE", visibility: "PERSON_HR", createdAt: new Date(), filename: null, link: "https://drive.google.com/x" });
    await expect(replaceDocumentFile(hr(), "lnk", file(PDF2, "c.pdf"))).rejects.toMatchObject({ status: 400 });
    expect(db.versions).toHaveLength(0);
  });

  it("refuses a file whose contents aren't what its name says, and keeps the current one", async () => {
    await expect(replaceDocumentFile(hr(), "c1", file(new TextEncoder().encode("<html>"), "c.pdf"))).rejects.toMatchObject({ status: 400 });
    expect(db.docs.find((d) => d.id === "c1")!.filename).toBe("contract-v1.pdf");
    expect(db.versions).toHaveLength(0);
  });

  it("keeps the old file as v1, the title and who can see it unchanged, and HR sees the history", async () => {
    const doc = await replaceDocumentFile(hr(), "c1", file(PDF2, "contract-v2.pdf"));
    expect(doc).toMatchObject({ title: "Contract", visibility: "PERSON_HR", filename: "contract-v2.pdf", status: "ON_FILE" });
    expect(db.versions).toEqual([expect.objectContaining({ documentId: "c1", filename: "contract-v1.pdf", storageKey: "k1", uploadedById: "u-first", replacedById: "u-viewer" })]);
    expect(doc.history).toMatchObject({ version: 2, replacedBy: "Siân Woolridge", earlier: [{ filename: "contract-v1.pdf", addedAt: "2025-01-06T00:00:00.000Z" }] });
    expect(db.logs).toEqual([expect.objectContaining({ action: "ADD_DOCUMENT", detail: "Contract: replaced (v2)" })]);

    await replaceDocumentFile(hr(), "c1", file(PDF, "contract-v3.pdf"));
    const listed = (await listDocuments(hr(), "r-dev", "2026-12-17")).documents.find((d) => d.id === "c1")!;
    expect(listed.history!.version).toBe(3);
    // Newest first, each added when it replaced the one before.
    expect(listed.history!.earlier.map((v) => v.filename)).toEqual(["contract-v2.pdf", "contract-v1.pdf"]);
    expect(listed.history!.earlier[1].addedAt).toBe("2025-01-06T00:00:00.000Z");
    expect(listed.history!.earlier[0].addedAt).toBe((db.versions[0].replacedAt as Date).toISOString());
  });

  it("shows the person only the current file, never the history, and they can't open an earlier one", async () => {
    await replaceDocumentFile(hr(), "c1", file(PDF2, "contract-v2.pdf"));
    const mine = (await listDocuments(self(), "r-dev", "2026-12-17")).documents.find((d) => d.id === "c1")!;
    expect(mine.filename).toBe("contract-v2.pdf");
    expect(mine.history).toBeNull();
    const versionId = db.versions[0].id as string;
    await expect(openDocument(self(), "c1", versionId)).rejects.toMatchObject({ status: 404 });
  });

  it("opens an earlier version for HR, and logs it", async () => {
    await replaceDocumentFile(hr(), "c1", file(PDF2, "contract-v2.pdf"));
    db.logs = [];
    const opened = await openDocument(hr(), "c1", db.versions[0].id as string);
    expect(opened.filename).toBe("contract-v1.pdf");
    expect(db.logs).toEqual([expect.objectContaining({ action: "DOWNLOAD_DOCUMENT", detail: "Contract (earlier version)" })]);
    await expect(openDocument(hr(), "c1", "not-a-version")).rejects.toMatchObject({ status: 404 });
  });

  it("puts a person's upload that was waiting to be checked on file when HR replaces it", async () => {
    Object.assign(db.docs.find((d) => d.id === "c1")!, { status: "TO_CHECK", uploadedBySelf: true });
    const doc = await replaceDocumentFile(hr(), "c1", file(PDF2, "contract-v2.pdf"));
    expect(doc).toMatchObject({ status: "ON_FILE", uploadedBySelf: false });
  });

  it("deletes the earlier files with the document", async () => {
    await replaceDocumentFile(hr(), "c1", file(PDF2, "contract-v2.pdf"));
    vi.mocked(deleteStoredUpload).mockClear();
    await deleteDocument(hr(), "c1");
    expect(vi.mocked(deleteStoredUpload).mock.calls.map((c) => c[0])).toContain("k1");
  });
});
