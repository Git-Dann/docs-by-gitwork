import { beforeEach, describe, expect, it, vi } from "vitest";
import { GITWORK_IDENTITY } from "@/lib/workspace-identity";

const h = vi.hoisted(() => ({
  source: null as null | { id: string; clientId: string | null; documentNumber: string | null; metadata: unknown },
  create: vi.fn(),
  findSource: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: { findFirst: h.findSource, create: h.create },
    workspaceClient: { findFirst: vi.fn(async () => ({ id: "c1", name: "Big Wedge" })) },
  },
}));
vi.mock("@/server/workspace-identity", () => ({ loadWorkspaceIdentity: vi.fn(async () => GITWORK_IDENTITY) }));
vi.mock("@/server/workspace-billing", () => ({
  loadBilling: vi.fn(async () => ({ accountName: "", bankName: "", sortCode: "", accountNumber: "", iban: "", bic: "", paymentDays: 30, vatRate: 20 })),
}));
vi.mock("@/server/documents/press-suite/numbering", () => ({ allocateSuiteNumber: vi.fn(async () => "INV-2026-007") }));
vi.mock("@/server/proposals", () => ({ proposalInclude: {} }));

const { createSuiteFollowUp } = await import("@/server/documents/press-suite/create");

const items = [{ description: "Build", quantity: 1, unitPrice: 1000 }];
type Written = { clientId: string | null; documentNumber: string; documentType: string; metadata: Record<string, unknown> & { pressSuiteMoney?: unknown } };
const run = async (kind: "invoice-from-quote" | "next-invoice") =>
  (await createSuiteFollowUp({ workspaceId: "w1", sourceId: "s1", kind, ownerId: "u1", author: { name: "Dan", email: "dan@x.test" } })) as unknown as Written | null;

describe("suite follow-ups", () => {
  beforeEach(() => {
    h.findSource.mockReset().mockImplementation(async () => h.source);
    h.create.mockReset().mockImplementation(async ({ data }) => data);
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
});
