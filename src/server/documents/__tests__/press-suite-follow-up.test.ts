import { beforeEach, describe, expect, it, vi } from "vitest";
import { GITWORK_IDENTITY } from "@/lib/workspace-identity";

const h = vi.hoisted(() => ({
  source: null as null | { id: string; clientId: string | null; documentNumber: string | null; metadata: unknown; createdAt?: Date },
  create: vi.fn(),
  update: vi.fn(),
  findSource: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: { findFirst: h.findSource, create: h.create, update: h.update },
    workspaceClient: { findFirst: vi.fn(async () => ({ id: "c1", name: "Big Wedge" })) },
  },
}));
vi.mock("@/server/workspace-identity", () => ({
  loadWorkspaceIdentity: vi.fn(async () => GITWORK_IDENTITY),
  loadWorkspaceBrand: vi.fn(async () => ({ identity: GITWORK_IDENTITY, documentBranding: {}, docTheme: null })),
}));
vi.mock("@/server/workspace-billing", () => ({
  loadBilling: vi.fn(async () => ({ accountName: "", bankName: "", sortCode: "", accountNumber: "", iban: "", bic: "", paymentDays: 30, vatRate: 20 })),
}));
vi.mock("@/server/documents/press-suite/numbering", () => ({ allocateSuiteNumber: vi.fn(async () => "INV-2026-007") }));
vi.mock("@/server/proposals", () => ({ proposalInclude: {} }));

const { createSuiteFollowUp, setInvoicePaid } = await import("@/server/documents/press-suite/create");

const items = [{ description: "Build", quantity: 1, unitPrice: 1000 }];
type Written = { clientId: string | null; documentNumber: string; documentType: string; metadata: Record<string, unknown> & { pressSuiteMoney?: unknown } };
const run = async (
  kind: "invoice-from-quote" | "next-invoice" | "reminder-from-invoice" | "receipt-from-invoice" | "credit-from-invoice",
  extra: { items?: typeof items } = {},
) =>
  (await createSuiteFollowUp({ workspaceId: "w1", sourceId: "s1", kind, ownerId: "u1", author: { name: "Dan", email: "dan@x.test" }, ...extra })) as unknown as Written | null;

describe("suite follow-ups", () => {
  beforeEach(() => {
    h.findSource.mockReset().mockImplementation(async () => h.source);
    h.create.mockReset().mockImplementation(async ({ data }) => data);
    h.update.mockReset().mockImplementation(async ({ data }) => data);
  });

  it("an invoice from a quote keeps the client and lines, and names the quote", async () => {
    h.source = { id: "s1", clientId: "c1", documentNumber: "QUO-2026-002", metadata: { pressSuite: "quote", pressSuiteMoney: { items, vatRate: 20 } } };
    const data = await run("invoice-from-quote");
    expect(h.findSource).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "s1", workspaceId: "w1", documentType: "PRESS" }) }));
    expect(data).toMatchObject({ clientId: "c1", documentNumber: "INV-2026-007", documentType: "PRESS" });
    expect(data!.metadata).toMatchObject({ pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20, fromQuote: "QUO-2026-002" } });
  });

  it("the next invoice copies the lines but not the quote reference", async () => {
    h.source = { id: "s1", clientId: "c1", documentNumber: "INV-2026-006", metadata: { pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20, fromQuote: "QUO-1" } } };
    const data = await run("next-invoice");
    expect(data!.metadata.pressSuiteMoney).toEqual({ items, vatRate: 20 });
  });

  it("a quote made before lines existed still gives an invoice, with placeholders", async () => {
    h.source = { id: "s1", clientId: null, documentNumber: "QUO-1", metadata: { pressSuite: "quote" } };
    const data = await run("invoice-from-quote");
    expect(data!.metadata.pressSuiteMoney).toEqual({ items: [], vatRate: 20, fromQuote: "QUO-1" });
  });

  it("refuses the wrong kind of source, or one it can't find", async () => {
    h.source = { id: "s1", clientId: null, documentNumber: "X", metadata: { pressSuite: "letter" } };
    expect(await run("next-invoice")).toBeNull();
    h.source = { id: "s1", clientId: null, documentNumber: "X", metadata: { pressSuite: "invoice" } };
    expect(await run("invoice-from-quote")).toBeNull();
    h.source = null;
    expect(await run("next-invoice")).toBeNull();
    expect(h.create).not.toHaveBeenCalled();
  });

  const invoice = (meta: Record<string, unknown> = {}) => ({
    id: "s1",
    clientId: "c1",
    documentNumber: "INV-2026-006",
    createdAt: new Date("2026-11-01T10:00:00Z"),
    metadata: { pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20 }, pressSuiteDueAt: "2026-12-01T00:00:00.000Z", ...meta },
  });

  it("a receipt is written against the invoice, and marks it paid (§342)", async () => {
    h.source = invoice();
    const data = await run("receipt-from-invoice");
    expect(data!.metadata).toMatchObject({ pressSuite: "receipt", pressSuiteFrom: "s1" });
    expect(h.update).toHaveBeenCalledTimes(1);
    const written = h.update.mock.calls[0]![0] as { where: { id: string }; data: { metadata: Record<string, unknown> } };
    expect(written.where.id).toBe("s1");
    expect(typeof written.data.metadata.pressSuitePaidAt).toBe("string");
    expect(written.data.metadata.pressSuiteMoney).toEqual({ items, vatRate: 20 });
  });

  it("an invoice already paid keeps its paid date when a second receipt is made", async () => {
    h.source = invoice({ pressSuitePaidAt: "2026-11-20T00:00:00.000Z" });
    await run("receipt-from-invoice");
    expect(h.update).not.toHaveBeenCalled();
  });

  it("a reminder and a credit note don't touch the invoice, and refuse a quote", async () => {
    h.source = invoice();
    expect((await run("reminder-from-invoice"))!.metadata.pressSuite).toBe("payment-reminder");
    expect((await run("credit-from-invoice"))!.metadata.pressSuite).toBe("credit-note");
    expect(h.update).not.toHaveBeenCalled();
    h.source = { ...invoice(), metadata: { pressSuite: "quote" } };
    expect(await run("reminder-from-invoice")).toBeNull();
  });

  it("a credit note carries the lines it credits and names the invoice, so Billing counts it (§370)", async () => {
    h.source = invoice();
    const all = await run("credit-from-invoice");
    expect(all!.metadata).toMatchObject({ pressSuite: "credit-note", pressSuiteFrom: "s1", pressSuiteMoney: { items, vatRate: 20 } });
    const part = [{ description: "Half a day back", quantity: 0.5, unitPrice: 1000 }];
    const chosen = await run("credit-from-invoice", { items: part });
    expect(chosen!.metadata.pressSuiteMoney).toEqual({ items: part, vatRate: 20 });
  });

  it("a credit note against an invoice without lines has none either; other follow-ups never carry a credit's lines", async () => {
    h.source = { ...invoice(), metadata: { pressSuite: "invoice" } };
    expect((await run("credit-from-invoice"))!.metadata.pressSuiteMoney).toBeUndefined();
    h.source = invoice();
    expect((await run("reminder-from-invoice", { items }))!.metadata.pressSuiteMoney).toBeUndefined();
  });
});

describe("setInvoicePaid", () => {
  beforeEach(() => {
    h.findSource.mockReset().mockImplementation(async () => h.source);
    h.update.mockReset().mockResolvedValue({});
  });

  it("keeps the date an invoice was first paid when it is marked paid again", async () => {
    h.source = {
      id: "s1",
      clientId: "c1",
      documentNumber: "INV-2026-001",
      metadata: { pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20 }, pressSuitePaidAt: "2026-11-01T00:00:00.000Z" },
    };
    await setInvoicePaid("w1", "s1", true);
    const written = h.update.mock.calls[0]![0] as { data: { metadata: Record<string, unknown> } };
    expect(written.data.metadata.pressSuitePaidAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("stamps today on an unpaid invoice, and clears it when marked unpaid", async () => {
    h.source = { id: "s1", clientId: "c1", documentNumber: "INV-2026-001", metadata: { pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20 } } };
    await setInvoicePaid("w1", "s1", true);
    const stamped = (h.update.mock.calls[0]![0] as { data: { metadata: Record<string, unknown> } }).data.metadata.pressSuitePaidAt;
    expect(typeof stamped).toBe("string");
    h.source = { ...h.source, metadata: { pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20 }, pressSuitePaidAt: stamped } };
    await setInvoicePaid("w1", "s1", false);
    expect((h.update.mock.calls[1]![0] as { data: { metadata: Record<string, unknown> } }).data.metadata).not.toHaveProperty("pressSuitePaidAt");
  });
});
