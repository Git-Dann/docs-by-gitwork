/**
 * The business suite (§337), asserted on what each template actually writes: every template builds
 * a .docx the editor's own parser opens, carries both parties' details, never invents what Foundry
 * does not hold, and another business's documents never say "Gitwork".
 */
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

// Numbering's database half is not under test here; only its pure series arithmetic is.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/documents", () => ({ allocateDocumentNumber: vi.fn() }));
import { parseDocx } from "@casualoffice/docs/headless";

import { SUITE_TEMPLATES, SUITE_TEMPLATE_IDS, suiteTemplate } from "@/lib/press-suite";
import { GITWORK_IDENTITY, workspaceIdentity } from "@/lib/workspace-identity";
import { buildSuiteDocument, draftSuiteDocument } from "@/server/documents/press-suite/build";
import { cell, type SuiteContext } from "@/server/documents/press-suite/context";
import { blueprintToMarkdown } from "@/server/documents/press-suite/from-blueprint";
import { formatSeriesNumber, highestInSeries } from "@/server/documents/press-suite/numbering";
import { SUITE_BUILDERS } from "@/server/documents/press-suite/templates";
import { bodyXml } from "@/server/documents/press-body";
import { ndaSectionBlueprints } from "@/lib/templates/nda";
import { msaSectionBlueprints } from "@/lib/templates/msa";
import { dsaSectionBlueprints } from "@/lib/templates/dsa";

const DATE = new Date("2026-12-13T10:00:00Z");

const CLIENT = {
  name: "Big Wedge",
  legalCompanyName: "Big Wedge Golf Ltd",
  companyNumber: "12345678",
  vatNumber: "GB 111 2222 33",
  billingAddressLine1: "1 Fairway Road",
  billingCity: "Leeds",
  billingPostcode: "LS1 1AA",
  primaryContactName: "Sam Patel",
  invoiceEmail: "accounts@bigwedge.example",
};

const ctx = (over: Partial<SuiteContext> = {}): SuiteContext => ({
  identity: GITWORK_IDENTITY,
  client: CLIENT,
  documentNumber: "INV-2026-007",
  date: DATE,
  author: { name: "Harry Brown", email: "harry@example.com" },
  ...over,
});

const OTHER = workspaceIdentity({
  slug: "acme",
  name: "Acme Studio",
  branding: { companyName: "Acme Studio", legal: { legalName: "Acme Studio Ltd", companyNumber: "87654321", address: "2 High Street, York" } },
});

const docXml = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["word/document.xml"]!);
const textOf = (xml: string) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(" ");

describe("the catalogue", () => {
  it("has a builder for every template, and a template for every builder", () => {
    expect(Object.keys(SUITE_BUILDERS).sort()).toEqual([...SUITE_TEMPLATE_IDS].sort());
  });

  it("has unique ids", () => {
    expect(new Set(SUITE_TEMPLATE_IDS).size).toBe(SUITE_TEMPLATES.length);
  });
});

describe.each(SUITE_TEMPLATES.map((t) => [t.id]))("%s", (id) => {
  it("builds a .docx the editor opens, with the client and the number in it", async () => {
    const bytes = await buildSuiteDocument(id, ctx());
    const parsed = await parseDocx(bytes, { parseHeadersFooters: true });
    expect(parsed.package.document.content.length).toBeGreaterThan(3);
    const text = textOf(docXml(bytes));
    if (suiteTemplate(id)!.forClient) expect(text).toMatch(/Big Wedge/i);
    expect(docXml(bytes)).not.toContain("**");
  });

  it("does not say Gitwork when another business makes it", async () => {
    const text = textOf(docXml(await buildSuiteDocument(id, ctx({ identity: OTHER }))));
    expect(text.match(/.{0,60}gitwork.{0,60}/i)?.[0]).toBeUndefined();
  });

  it("leaves no merge variable unresolved", () => {
    expect(draftSuiteDocument(id, ctx()).body).not.toMatch(/\{\{/);
  });
});

describe("letterhead documents", () => {
  it("an invoice has no cover page and carries both parties and the VAT lines", async () => {
    const xml = docXml(await buildSuiteDocument("invoice", ctx()));
    expect(xml).not.toContain("<w:titlePg/>");
    const text = textOf(xml);
    for (const s of ["Big Wedge Golf Ltd", "GB 111 2222 33", "accounts@bigwedge.example", "INV-2026-007", "VAT at 20%", "Gitwork Group Ltd", "468314867"]) {
      expect(text).toContain(s);
    }
  });

  it("never invents bank details", () => {
    const body = draftSuiteDocument("invoice", ctx()).body;
    expect(body).toContain("[Sort code]");
    expect(body).toContain("[Account number]");
  });

  it("a covered document keeps its cover page", async () => {
    expect(docXml(await buildSuiteDocument("proposal", ctx()))).toContain("<w:titlePg/>");
  });

  it("with no client, the client's details are placeholders", () => {
    const body = draftSuiteDocument("invoice", ctx({ client: null })).body;
    expect(body).toContain("[Client legal name]");
    expect(body).toContain("[Address]");
  });
});

describe("the body writer's new syntax", () => {
  it("draws a ruled table with a header row and a total row", () => {
    const xml = bodyXml("| A | B |\n|------|--:|\n| x | 1 |\n| **Total** | **2** |");
    expect(xml).toContain("<w:tblHeader/>");
    expect(xml).toMatch(/w:jc w:val="right"/);
    expect(xml).toMatch(/<w:top w:val="single" w:sz="8"/);
  });

  it("a table with no separator is borderless", () => {
    const xml = bodyXml("| a | b |");
    expect(xml).toContain("<w:tbl>");
    expect(xml).not.toContain("<w:tblHeader/>");
  });

  it("clauses hang their numbers, and sub-clauses sit under them", () => {
    const xml = bodyXml("1.1 First clause\n(a) a sub-clause");
    expect(xml).toMatch(/w:left="720" w:hanging="720"/);
    expect(xml).toMatch(/w:left="1440" w:hanging="720"/);
  });

  it("a cell's #### line is an eyebrow, not literal hashes", () => {
    const xml = bodyXml("| #### From<br>Acme | b |");
    expect(textOf(xml)).toContain("FROM");
    expect(textOf(xml)).not.toContain("####");
  });
});

describe("the converted contracts", () => {
  it.each([
    ["nda", ndaSectionBlueprints],
    ["msa", msaSectionBlueprints],
    ["dpa", dsaSectionBlueprints],
  ] as const)("%s maps every block it contains", (_id, blueprints) => {
    const { skipped } = blueprintToMarkdown(blueprints, {}, { ours: "Gitwork Group Ltd", theirs: "Big Wedge Golf Ltd" });
    expect(skipped).toEqual([]);
  });

  it("numbers the NDA's fifteen sections in order, so its cross-references hold", () => {
    const body = draftSuiteDocument("nda", ctx()).body;
    const headings = [...body.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));
    expect(headings).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it("names the client on the signature page", () => {
    expect(draftSuiteDocument("msa", ctx()).body).toMatch(/\*\*Big Wedge Golf Ltd\*\*/);
  });
});

describe("numbering", () => {
  it("takes the highest number in the series, ignoring other prefixes and years", () => {
    expect(highestInSeries(["INV-2026-004", "INV-2026-011", "INV-2025-090", "QUO-2026-050", null], "INV", 2026)).toBe(11);
    expect(highestInSeries([], "INV", 2026)).toBe(0);
    expect(formatSeriesNumber("INV", 2026, 12)).toBe("INV-2026-012");
  });
});

describe("links (§338)", () => {
  it("a letterhead's email and website are real hyperlinks with external relationships", async () => {
    const zip = unzipSync(await buildSuiteDocument("invoice", ctx()));
    const xml = strFromU8(zip["word/document.xml"]!);
    const rels = strFromU8(zip["word/_rels/document.xml.rels"]!);
    const ids = [...xml.matchAll(/<w:hyperlink r:id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    for (const id of ids) expect(rels).toMatch(new RegExp(`Id="${id}"[^>]*TargetMode="External"`));
    expect(rels).toContain('Target="mailto:hello@gitwork.co.uk"');
    expect(xml).not.toContain("__PRESS_LINK_");
    await expect(parseDocx(await buildSuiteDocument("invoice", ctx()), { parseHeadersFooters: true })).resolves.toBeTruthy();
  });

  it("square brackets alone stay a placeholder, not a link", () => {
    const xml = bodyXml("Pay to [Sort code] or see [the site](https://example.com)");
    expect(textOf(xml)).toContain("[Sort code]");
    expect(textOf(xml)).toContain("the site");
    expect(textOf(xml)).not.toContain("](");
  });

  it("writing the body again replaces the old links rather than piling them up", async () => {
    const { setPressBody } = await import("@/server/documents/press-body");
    const once = await buildSuiteDocument("invoice", ctx());
    const twice = setPressBody(once, "See [one link](https://one.test)");
    const rels = strFromU8(unzipSync(twice)["word/_rels/document.xml.rels"]!);
    expect(rels.match(/rIdPressLink/g)).toHaveLength(1);
    expect(rels).toContain("https://one.test");
  });
});

describe("money on suite documents (§340)", () => {
  const billing = {
    accountName: "Gitwork Ltd",
    bankName: "Starling Bank",
    sortCode: "60-83-71",
    accountNumber: "12345678",
    iban: "",
    bic: "",
    paymentDays: 14,
    vatRate: 20,
  };
  const items = [
    { description: "Discovery workshop", quantity: 2, unitPrice: 750 },
    { description: "Design | build", quantity: 1, unitPrice: 4500.5 },
  ];

  it("an invoice prints the saved bank details and terms, with nothing left to fill in", () => {
    const body = draftSuiteDocument("invoice", ctx({ billing })).body;
    expect(body).toContain("Bank Starling Bank  ·  Account 12345678  ·  Sort code 60-83-71");
    expect(body).toContain("**Gitwork Ltd**");
    expect(body).toContain("(14 days from the invoice date)");
    expect(body).not.toContain("[Sort code]");
    expect(body).not.toMatch(/\[IBAN/);
  });

  it("an IBAN-only business isn't asked for a sort code", () => {
    const body = draftSuiteDocument("invoice", ctx({ billing: { ...billing, sortCode: "", accountNumber: "", iban: "GB29 NWBK 6016 1331 9268 19", bic: "NWBKGB2L" } })).body;
    expect(body).toContain("IBAN GB29 NWBK 6016 1331 9268 19  ·  BIC NWBKGB2L");
    expect(body).not.toContain("Sort code");
  });

  it("priced lines are written with real totals, and a pipe can't break the table", () => {
    const body = draftSuiteDocument("invoice", ctx({ billing, money: { items, vatRate: 20 } })).body;
    expect(body).toContain("| Discovery workshop | 2 | £750.00 | £1,500.00 |");
    expect(body).toContain("| Design / build | 1 | £4,500.50 | £4,500.50 |");
    expect(body).toContain("| Subtotal | | | £6,000.50 |");
    expect(body).toContain("| VAT at 20% | | | £1,200.10 |");
    expect(body).toContain("**£7,200.60**");
    expect(body).not.toContain("[£0.00]");
  });

  it("a quote takes its lines too, and a document's own VAT rate wins over the default", () => {
    const body = draftSuiteDocument("quote", ctx({ billing, money: { items, vatRate: 0 } })).body;
    expect(body).toContain("| VAT at 0% | | | £0.00 |");
    expect(body).toContain("**£6,000.50**");
  });

  it("an invoice raised from a quote names the quote", () => {
    const body = draftSuiteDocument("invoice", ctx({ money: { items, vatRate: 20, fromQuote: "QUO-2026-004" } })).body;
    expect(body).toContain("QUO-2026-004");
  });

  it("the saved payment terms reach the contracts too", () => {
    expect(draftSuiteDocument("terms-of-business", ctx({ billing })).body).toContain("payable within 14 days");
  });

  it("every template still writes a valid .docx with money and bank details in context", async () => {
    for (const id of SUITE_TEMPLATE_IDS) {
      const bytes = await buildSuiteDocument(id, ctx({ billing, money: { items, vatRate: 20 } }));
      expect(docXml(bytes), id).toContain("<w:body>");
    }
  });
});

describe("documents raised against an invoice (§342)", () => {
  const items = [{ description: "Build | launch", quantity: 2, unitPrice: 1000 }];
  const against = {
    number: "INV-2026-004",
    date: new Date("2026-11-01T10:00:00Z"),
    dueAt: new Date("2026-12-01T00:00:00Z"),
    items,
    vatRate: 20,
  };

  it("the reminder names the invoice, its dates and what is owed, and greets the contact", () => {
    const body = draftSuiteDocument("payment-reminder", ctx({ against })).body;
    expect(body).toContain("Dear Sam,");
    expect(body).toMatch(/\| INV-2026-004 \| 1 November 2026 \| 1 December 2026 \| £2,400\.00 \|/);
    expect(body).not.toContain("[INV-0000-000]");
  });

  it("the receipt is for the invoice total, paid in full", () => {
    const body = draftSuiteDocument("receipt", ctx({ against })).body;
    expect(body).toContain("INV-2026-004");
    expect(body).toContain("**£2,400.00**");
  });

  it("the credit note starts from the invoice's lines, with a pipe made safe", () => {
    const body = draftSuiteDocument("credit-note", ctx({ against })).body;
    expect(body).toContain("| Build / launch | £2,000.00 |");
    expect(body).toContain("**Total credited (GBP)** | **£2,400.00**");
    expect(body).toContain("Against invoice");
  });

  it("without an invoice they keep their placeholders", () => {
    expect(draftSuiteDocument("payment-reminder", ctx()).body).toContain("INV-0000-000");
    expect(draftSuiteDocument("credit-note", ctx()).body).toContain("[£0.00]");
  });
});


// §430: code scanning asked for backslashes to be escaped too; the Press table reader knows only
// `\|`, so the right escaping is pipes alone, and a value's own backslash survives the round trip.
describe("a letterhead cell's escaping", () => {
  it("round-trips pipes and backslashes through the Press table reader", () => {
    const md = `| ${cell(["a|b", "c\\|d", "e\\"])} | x |`;
    expect(md).toBe("| a\\|b<br>c\\\\|d<br>e\\ | x |");
    const text = [...bodyXml(md).matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]);
    expect(text).toEqual(expect.arrayContaining(["a|b", "c\\|d", "e\\", "x"]));
  });
});
