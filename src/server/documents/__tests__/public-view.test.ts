import { describe, expect, it } from "vitest";
import { forPublicDocument } from "../public-view";
import type { ProposalDocument } from "@/types/proposal";

const doc = {
  id: "d1",
  title: "Proposal",
  labels: ["chase"],
  metadata: {
    client: "Acme", owner: "Sam", version: "v1", docTheme: "foundry", productSignOff: true, techSignOff: false, approvalChecked: true,
    notes: "SECRET notes", internalComments: "SECRET meeting summary", acceptance: { email: "secret@client.example" },
  },
  costLineItems: [{ subtotal: 100 }],
  links: [{ label: "Site", notes: "Shown in the document" }],
  sections: [
    { id: "s1", key: "introduction", title: "Intro", isVisible: true, sortOrder: 0, data: { statement: "Hello" }, speakerNotes: "SECRET say it slowly" },
    { id: "s2", key: "risks", title: "SECRET risks", description: "SECRET", isVisible: false, sortOrder: 1, data: { body: "SECRET risk" } },
    { id: "s3", key: "costing", title: "Costing", isVisible: false, sortOrder: 2, data: { currency: "USD", paymentSchedule: ["SECRET"] } },
    { id: "s4", key: "touchpoints", title: "Touchpoints", isVisible: false, sortOrder: 3, data: { items: [{ title: "SECRET a" }, { title: "SECRET b" }] } },
  ],
} as unknown as ProposalDocument;

describe("forPublicDocument", () => {
  const out = forPublicDocument(doc);

  it("sends nothing internal", () => {
    expect(JSON.stringify(out)).not.toMatch(/secret|chase/i);
  });

  it("keeps what the client's page draws", () => {
    expect(out.metadata).toMatchObject({ client: "Acme", owner: "Sam", version: "v1", docTheme: "foundry" });
    expect(out.sections[0]).toMatchObject({ title: "Intro", data: { statement: "Hello" } });
    expect(out.links[0].notes).toBe("Shown in the document");
    expect(out.costLineItems).toHaveLength(1);
  });

  it("keeps a hidden section's place, and the little the cover reads from it", () => {
    expect(out.sections.map((s) => [s.key, s.isVisible])).toEqual(doc.sections.map((s) => [s.key, s.isVisible]));
    expect(out.sections[2].data).toEqual({ currency: "USD" });
    expect((out.sections[3].data as unknown as { items: unknown[] }).items).toHaveLength(2);
  });

  it("copes with a stored signing copy that has no metadata", () => {
    expect(() => forPublicDocument({ ...doc, metadata: undefined, sections: undefined } as unknown as ProposalDocument)).not.toThrow();
  });
});
