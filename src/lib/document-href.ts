/**
 * Where a document opens — ONE map, shared by everything that links to one.
 *
 * Every file-backed type has its own editor, because none of them has sections for the Blocks
 * editor to render. This started life inside the library list (§215) and was the only copy, so
 * anything else that built a document URL — the MCP's `editUrl`, a hand-typed link — sent a Press
 * document to the Blocks editor, which showed a scaffold of empty blocks over a .docx it could
 * not see and would have saved sections onto it (§238). `/app/docs/[id]` now redirects using this
 * same map, so a wrong link is corrected rather than quietly opening the wrong editor.
 *
 * It is also where a type with NO editor is answered: GRID maps to the library since §247.
 */

import { deckHref, type DeckTemplateHouse } from "@/lib/deck-templates";
import type { FileBackedDocumentType } from "@/types/proposal";

const FILE_BACKED_HREF: Record<FileBackedDocumentType, (id: string, brand?: DeckTemplateHouse) => string> = {
  DECK: (id, brand) => deckHref(id, brand),
  PRESS: (id) => `/app/docs/press/${id}`,
  // Grid's editor is parked (§247). A GRID document still exists as a row and still has its
  // `gridDoc`, so it needs somewhere to go — the library, not the Blocks editor, which would
  // render a scaffold of empty blocks over a workbook it cannot read.
  GRID: () => "/app/docs",
};

/** The editor URL for a document. Blocks unless its type keeps its content in a file. */
export function documentHref(
  doc: { id: string; documentType?: string | null },
  brand?: DeckTemplateHouse,
): string {
  const open = FILE_BACKED_HREF[doc.documentType as FileBackedDocumentType];
  return open ? open(doc.id, brand) : `/app/docs/${doc.id}`;
}

/** Whether this type's content lives in a file, and so NOT in the Blocks editor. */
export function isFileBacked(documentType?: string | null): documentType is FileBackedDocumentType {
  return documentType != null && documentType in FILE_BACKED_HREF;
}
