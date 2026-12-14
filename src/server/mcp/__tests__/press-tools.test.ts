/**
 * The Press MCP tools (§345): the business suite is Admin+, writing needs 'Manage documents',
 * signing needs 'Share documents', and every document is found through the same reach check as
 * the other document tools.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  reach: true,
  doc: { id: "d1", workspaceId: "w", clientId: "c1", ownerId: "u1", visibility: "WORKSPACE", documentType: "PRESS", title: "MSA" },
  suiteCalls: [] as unknown[],
  paid: [] as unknown[],
  sent: [] as unknown[],
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: {
      findUnique: vi.fn(async () => state.doc),
      findUniqueOrThrow: vi.fn(async () => ({ ...state.doc, pressDoc: null, archivedAt: null, client: null, clientName: null, documentNumber: null })),
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
    },
  },
}));
vi.mock("@/server/mcp/document-scope", () => ({ canReachDocument: vi.fn(async () => state.reach) }));
vi.mock("@/server/documents/press-suite/create", () => ({
  createSuiteDocument: vi.fn(async (input: unknown) => {
    state.suiteCalls.push(input);
    return { id: "new", title: "Invoice", documentNumber: "INV-0001", documentType: "PRESS" };
  }),
  createSuiteFollowUp: vi.fn(async () => null),
  setInvoicePaid: vi.fn(async (_w: string, id: string, paid: boolean) => {
    state.paid.push({ id, paid });
    return { total: 100, dueAt: null, paidAt: paid ? "2026-12-14" : null };
  }),
}));
vi.mock("@/server/documents/press-sign", () => ({
  PRESS_SIGN_SELECT: {},
  PressSignRefused: class extends Error {},
  pressSignRoles: vi.fn(() => ["Client"]),
  pressSignatureInFlight: vi.fn(async () => null),
  suggestedSigner: vi.fn(() => ({ name: "", email: "" })),
  sendPressForSignature: vi.fn(async (input: unknown) => {
    state.sent.push(input);
    return { id: "r", status: "SENT", sentAt: null, signers: [{ name: "Jo" }] };
  }),
}));

import { buildPressTools } from "@/server/mcp/press-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const textResult = (payload: unknown, summary?: string) => ({ content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }] });
const resolveClient = vi.fn(async () => ({ id: "c1", slug: "wedge", name: "Big Wedge" }));
const tools = buildPressTools({ resolveClient, textResult });
const tool = (name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u1", email: "dan@gitwork.co.uk", name: "Dan", avatarUrl: null, role: "ADMIN",
  permissions: ["proposals", "docs.manage", "docs.share"], workspaceId: "w", membershipId: "m", ...over,
});

beforeEach(() => {
  state.reach = true;
  state.suiteCalls = [];
  state.paid = [];
  state.sent = [];
});

describe("the business suite is Admins and Super Admins only", () => {
  it.each(["list_press_templates", "create_press_from_template", "create_press_follow_up", "list_invoices", "set_invoice_paid"])("%s refuses Staff", async (name) => {
    const args =
      name === "create_press_from_template" ? { templateId: "invoice" } : name === "create_press_follow_up" ? { documentId: "d1", kind: "next-invoice" } : name === "set_invoice_paid" ? { documentId: "d1", paid: true } : {};
    await expect(tool(name).handler(user({ role: "STAFF" }), args)).rejects.toThrow(/Admins and Super Admins/);
  });

  it("an Admin lists the templates and creates an invoice with priced lines for a client", async () => {
    const list = await tool("list_press_templates").handler(user(), {});
    expect(list.content[0].text).toContain('"id":"invoice"');
    await tool("create_press_from_template").handler(user(), { templateId: "invoice", client: "wedge", items: [{ description: "Build", quantity: 2, unitPrice: 500 }] });
    expect(state.suiteCalls[0]).toMatchObject({ templateId: "invoice", clientId: "c1", money: { items: [{ description: "Build" }], vatRate: 20 } });
  });

  it("an unknown template is refused before anything is made", async () => {
    await expect(tool("create_press_from_template").handler(user(), { templateId: "nonsense" })).rejects.toThrow();
    expect(state.suiteCalls).toEqual([]);
  });

  it("mark paid goes through, on a document the caller can reach", async () => {
    await tool("set_invoice_paid").handler(user(), { documentId: "d1", paid: true });
    expect(state.paid).toEqual([{ id: "d1", paid: true }]);
    state.reach = false;
    await expect(tool("set_invoice_paid").handler(user(), { documentId: "d1", paid: false })).rejects.toThrow("Document not found.");
  });

  it("a follow-up that doesn't apply says so", async () => {
    await expect(tool("create_press_follow_up").handler(user(), { documentId: "d1", kind: "invoice-from-quote" })).rejects.toThrow(/needs to be a business-suite quote/);
  });
});

describe("writing and signing", () => {
  it.each([
    ["append_press_content", { documentId: "d1", markdown: "Hi" }],
    ["add_press_signature", { documentId: "d1" }],
    ["set_press_cover", { documentId: "d1" }],
    ["replace_press_file", { documentId: "d1", docxBase64: "UEsDBAoAAAAA" }],
  ])("%s needs 'Manage documents'", async (name, args) => {
    await expect(tool(name).handler(user({ permissions: ["proposals"] }), args)).rejects.toThrow(/Manage documents/);
  });

  it.each([
    ["get_press_signing", { documentId: "d1" }],
    ["send_press_for_signature", { documentId: "d1", signers: [{ role: "Client", name: "Jo", email: "jo@example.com" }] }],
  ])("%s needs 'Share documents'", async (name, args) => {
    await expect(tool(name).handler(user({ permissions: ["proposals", "docs.manage"] }), args)).rejects.toThrow(/Share documents/);
  });

  it("send_press_for_signature hands the signers to the shared sender, on a reachable document only", async () => {
    await tool("send_press_for_signature").handler(user(), { documentId: "d1", signers: [{ role: "Client", name: "Jo", email: "jo@example.com" }] });
    expect(state.sent[0]).toMatchObject({ senderId: "u1", signers: [{ role: "Client", name: "Jo" }] });
    state.reach = false;
    await expect(
      tool("send_press_for_signature").handler(user(), { documentId: "d1", signers: [{ role: "Client", name: "Jo", email: "jo@example.com" }] }),
    ).rejects.toThrow("Document not found.");
  });

  it("reading a document outside the caller's reach is 'not found'", async () => {
    state.reach = false;
    await expect(tool("read_press_text").handler(user(), { documentId: "d1" })).rejects.toThrow("Document not found.");
    await expect(tool("check_press_style").handler(user(), { documentId: "d1" })).rejects.toThrow("Document not found.");
  });

  it("a Press tool on a document with no Word file says what to do", async () => {
    await expect(tool("read_press_text").handler(user(), { documentId: "d1" })).rejects.toThrow(/no Word file yet/);
  });
});
