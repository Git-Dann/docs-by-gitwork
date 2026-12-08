import { DOCUMENT_TYPES, FILE_BACKED_DOC_TYPES, type DocumentType } from "@/types/proposal";

/**
 * Which document types an MCP client may create.
 *
 * Its own module so a test can read it: `handler.ts` pulls in Prisma, next-auth and the whole
 * server tree, and a node test that only wants this one list should not have to boot any of it.
 *
 * It is everything except DECK.
 *
 * DECK, PRESS and GRID keep their content in a file on the Document (`deckDoc` / `pressDoc` /
 * `gridDoc`). The test that matters is not "is it file-backed" but "can the server put something
 * in that file and can an agent then change it": PRESS can (the Gitwork template, then the Press
 * editor), GRID can (a blank workbook, then `set_grid_content`), DECK cannot — nothing here
 * composes a slide file, so creating one would hand back an empty shell the caller has no way to
 * fill. That is the whole of the narrowing, and it is DERIVED and named rather than a hand-typed
 * list that silently sat three types behind the enum.
 * `src/types/__tests__/document-types.test.ts` asserts which file-backed types are creatable, so
 * adding a fourth one fails loudly instead of quietly becoming creatable — or quietly NOT becoming
 * creatable, which is how GRID sat excluded after it gained a server-side blank workbook. That
 * file always existed; what it did NOT do, until §238, was assert this narrowing at all.
 */
// DECK is the only file-backed type the MCP cannot author: its bytes are a vendored slide app's
// own format and nothing here composes one. PRESS and GRID both can — PRESS from the Gitwork
// template (§213), GRID from `blankWorkbook()` (§238) — so an agent asking for either gets what
// the New-document modal gives a person, and `set_grid_content` / the Grid editor fill it in.
const MCP_AUTHORABLE_FILE_TYPES = ["PRESS", "GRID"] as const;
const MCP_UNCREATABLE_TYPES = FILE_BACKED_DOC_TYPES.filter(
  (type) => !(MCP_AUTHORABLE_FILE_TYPES as readonly string[]).includes(type),
);

export const MCP_CREATABLE_DOCUMENT_TYPES = DOCUMENT_TYPES.filter(
  (type): type is Exclude<DocumentType, (typeof MCP_UNCREATABLE_TYPES)[number]> =>
    !(MCP_UNCREATABLE_TYPES as readonly string[]).includes(type),
);
