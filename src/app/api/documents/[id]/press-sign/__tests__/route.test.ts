import { strToU8, zipSync } from "fflate";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const docx = (text: string) =>
  Buffer.from(zipSync({ "word/document.xml": strToU8(`<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`) }));

const h = vi.hoisted(() => ({
  actor: null as null | { id: string; name: string; email: string; share: boolean },
  doc: null as null | Record<string, unknown>,
  completed: null as null | { id: string },
  submit: vi.fn(),
  createRequest: vi.fn(),
  revoke: vi.fn(),
  archive: vi.fn(async (_id: string) => true),
}));

vi.mock("@/server/auth/effective-user", () => ({
  getEffectiveUserOrNull: vi.fn(async () => h.actor),
  canShareDocs: (u: { share: boolean }) => u.share,
}));
vi.mock("@/server/documents-scope", () => ({ documentForViewerWhere: vi.fn(async (id: string) => ({ id })) }));
vi.mock("@/server/docuseal", () => ({ createDocuSealDocxSubmission: h.submit, archiveDocuSealSubmission: h.archive }));
vi.mock("@/server/signatures", () => ({ createSignatureRequest: h.createRequest }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: { findFirst: vi.fn(async () => h.doc) },
    signatureRequest: {
      findFirst: vi.fn(async (args: { where: { status: unknown } }) => (args.where.status === "COMPLETED" ? h.completed : null)),
      findMany: vi.fn(async () => [{ docusealSubmissionId: "41" }]),
      updateMany: h.revoke,
      update: vi.fn(async () => ({})),
    },
    signatureSigner: { update: vi.fn(async () => ({})) },
  },
}));

import { GET, POST } from "../route";

const ctx = { params: Promise.resolve({ id: "d1" }) };
const url = "http://localhost/api/documents/d1/press-sign";
const post = (body: unknown) => POST(new NextRequest(url, { method: "POST", body: JSON.stringify(body) }), ctx);
const TAGS = "{{Company signature;role=Company;type=signature}} {{Client signature;role=Client;type=signature}}";

describe("Press send for signature (§344)", () => {
  beforeEach(() => {
    h.actor = { id: "u1", name: "Harry", email: "harry@example.com", share: true };
    h.doc = {
      id: "d1",
      title: "NDA",
      workspaceId: "w1",
      documentType: "PRESS",
      archivedAt: null,
      pressDoc: docx(TAGS),
      client: { name: "Big Wedge", primaryContactName: "Sam Patel", primaryContactEmail: "sam@bigwedge.example" },
    };
    h.completed = null;
    h.submit.mockReset().mockResolvedValue({
      id: "sub1",
      name: "NDA",
      submitters: [
        { id: "1", slug: "a", embed_src: "https://ds/s/a", role: "Company", email: "harry@example.com", name: "Harry", status: "pending" },
        { id: "2", slug: "b", embed_src: "https://ds/s/b", role: "Client", email: "sam@bigwedge.example", name: "Sam", status: "pending" },
      ],
    });
    h.createRequest.mockReset().mockResolvedValue({
      id: "r1",
      signers: [
        { id: "s1", role: "Company" },
        { id: "s2", role: "Client" },
      ],
    });
    h.revoke.mockReset();
  });

  it("GET reads the roles from the saved file and suggests who signs each", async () => {
    const res = await GET(new NextRequest(url), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).roles).toEqual([
      { role: "Company", name: "Harry", email: "harry@example.com" },
      { role: "Client", name: "Sam Patel", email: "sam@bigwedge.example" },
    ]);
  });

  it("sends the .docx to DocuSeal with a signer per role, withdrawing what was out before", async () => {
    const res = await post({
      signers: [
        { role: "client", name: "Sam", email: "sam@bigwedge.example" },
        { role: "Company", name: "Harry", email: "harry@example.com" },
        { role: "Witness", name: "Nobody", email: "n@example.com" },
      ],
    });
    expect(res.status).toBe(200);
    const sent = h.submit.mock.calls[0]![0];
    // The document's own spelling of each role, and only the roles it asks for.
    expect(sent.submitters.map((s: { role: string }) => s.role)).toEqual(["Company", "Client"]);
    expect(Buffer.from(sent.docxBase64, "base64").equals(h.doc!.pressDoc as Buffer)).toBe(true);
    expect(h.revoke).toHaveBeenCalledWith({ where: { documentId: "d1", status: { in: ["DRAFT", "SENT"] } }, data: { status: "REVOKED" } });
    expect(h.archive).toHaveBeenCalledWith("41");
  });

  it("refuses without the permission, without fields, with a role unfilled, or once signed", async () => {
    h.actor = { ...h.actor!, share: false };
    expect((await post({ signers: [] })).status).toBe(403);
    h.actor = { ...h.actor!, share: true };
    expect((await post({ signers: [{ role: "Company", name: "H", email: "harry@example.com" }] })).status).toBe(400);
    h.doc = { ...h.doc!, pressDoc: docx("no fields here") };
    expect((await post({ signers: [{ role: "Company", name: "H", email: "harry@example.com" }] })).status).toBe(400);
    h.doc = { ...h.doc!, pressDoc: docx(TAGS) };
    h.completed = { id: "done" };
    const both = [
      { role: "Company", name: "H", email: "harry@example.com" },
      { role: "Client", name: "S", email: "sam@bigwedge.example" },
    ];
    expect((await post({ signers: both })).status).toBe(409);
    h.doc = { ...h.doc!, documentType: "PROPOSAL" };
    expect((await post({ signers: both })).status).toBe(400);
    expect(h.submit).not.toHaveBeenCalled();
  });
});
