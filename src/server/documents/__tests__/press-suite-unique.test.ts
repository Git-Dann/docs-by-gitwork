/**
 * Every suite template is its own document (§344): no two share most of their wording, and no two
 * open their line table with the same prompt. The quote used to copy the invoice's "What was
 * delivered" line and its late-payment note, which make no sense on work not yet done.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/documents", () => ({ allocateDocumentNumber: vi.fn() }));

import { SUITE_TEMPLATE_IDS } from "@/lib/press-suite";
import { GITWORK_IDENTITY } from "@/lib/workspace-identity";
import { draftSuiteDocument } from "@/server/documents/press-suite/build";

const ctx = {
  identity: GITWORK_IDENTITY,
  client: { name: "Big Wedge" },
  documentNumber: "DOC-2026-001",
  date: new Date("2026-12-14T10:00:00Z"),
  author: { name: "Harry Brown", email: "harry@example.com" },
};

/** The lines a reader would recognise as the same wording: long enough to be more than a label. */
const lines = (id: string) =>
  new Set(
    draftSuiteDocument(id as never, ctx as never)
      .body.split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 24),
  );

describe("the suite templates are distinct", () => {
  const drafts = Object.fromEntries(SUITE_TEMPLATE_IDS.map((id) => [id, lines(id)]));

  it("no two share more than 60% of their wording", () => {
    const close: string[] = [];
    for (let i = 0; i < SUITE_TEMPLATE_IDS.length; i++)
      for (let j = i + 1; j < SUITE_TEMPLATE_IDS.length; j++) {
        const a = drafts[SUITE_TEMPLATE_IDS[i]!]!;
        const b = drafts[SUITE_TEMPLATE_IDS[j]!]!;
        const shared = [...a].filter((l) => b.has(l)).length;
        const ratio = shared / Math.min(a.size, b.size);
        if (ratio > 0.6) close.push(`${SUITE_TEMPLATE_IDS[i]} / ${SUITE_TEMPLATE_IDS[j]}: ${ratio.toFixed(2)}`);
      }
    expect(close).toEqual([]);
  });

  it("a quote prices work to come, not work delivered, and threatens no late payment", () => {
    const body = draftSuiteDocument("quote", ctx as never).body;
    expect(body).toContain("What is being quoted for");
    expect(body).toContain("Total quoted (GBP)");
    expect(body).not.toContain("What was delivered");
    expect(body).not.toContain("Late Payment");
  });

  it("an invoice still asks what was delivered, and what is due", () => {
    const body = draftSuiteDocument("invoice", ctx as never).body;
    expect(body).toContain("What was delivered");
    expect(body).toContain("Total due (GBP)");
  });
});
