/**
 * A document as someone outside the team may receive it: the share page and the signing page.
 *
 * Both hand the document to client components, so every field reaches the browser whether or not
 * it is drawn. The team's copy carries internal comments (a Scribe-drafted proposal keeps the
 * whole meeting summary there), presenter notes and sections switched off; "view source" showed
 * them all.
 */
import type { ProposalDocument, ProposalMetadata, ProposalSection } from "@/types/proposal";

/**
 * What the cover and the {{total}} token read from a section even when it is switched off.
 * Everything else in a hidden section stays here.
 */
const READ_WHEN_HIDDEN: Record<string, readonly string[]> = {
  introduction: ["statement", "summary"],
  signoff_footer: ["preparedBy", "team"],
  touchpoints: ["items"],
  costing: ["currency"],
};

function publicSection({ speakerNotes: _notes, ...section }: ProposalSection): ProposalSection {
  if (section.isVisible) return section;
  const data = (section.data ?? {}) as unknown as Record<string, unknown>;
  const keep = (READ_WHEN_HIDDEN[section.key] ?? []).filter((k) => k in data);
  const kept = Object.fromEntries(
    // Only how many touchpoints there are is shown, never what they say.
    keep.map((k) => [k, k === "items" && Array.isArray(data[k]) ? (data[k] as unknown[]).map(() => ({})) : data[k]]),
  );
  return { ...section, title: "", description: undefined, data: kept as unknown as ProposalSection["data"] };
}

export function forPublicDocument(document: ProposalDocument): ProposalDocument {
  // An allow-list, not a delete of the known internal keys: the stored JSON holds more than the
  // type says (an earlier acceptance's name, email and note).
  const m = document.metadata;
  const metadata: ProposalMetadata = {
    client: m?.client ?? "",
    owner: m?.owner ?? "",
    version: m?.version ?? "",
    // Our review track, not theirs.
    productSignOff: false,
    techSignOff: false,
    approvalChecked: false,
    ...(m?.expiryDate !== undefined ? { expiryDate: m.expiryDate } : {}),
    ...(m?.docTheme !== undefined ? { docTheme: m.docTheme } : {}),
  };
  return { ...document, metadata, labels: [], sections: (document.sections ?? []).map(publicSection) };
}
