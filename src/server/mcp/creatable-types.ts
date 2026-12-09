import { DOCUMENT_TYPES, FILE_BACKED_DOC_TYPES, type DocumentType } from "@/types/proposal";

/**
 * Which document types an MCP client may create.
 *
 * Its own module so a test can read it: `handler.ts` pulls in Prisma, next-auth and the whole
 * server tree, and a node test that only wants this one list should not have to boot any of it.
 *
 * It is everything except DECK and GRID.
 *
 * DECK, PRESS and GRID keep their content in a file on the Document (`deckDoc` / `pressDoc` /
 * `gridDoc`). The test that matters is not "is it file-backed" but "can the server put something
 * in that file and can an agent then change it": PRESS can (the Gitwork template, then the Press
 * editor). DECK cannot — nothing here composes a slide file. GRID could, until its editor was
 * parked (§246): a workbook an agent writes now has nothing that can open it, which is worse than
 * not offering it. Creating either would hand back a shell the caller has no way to fill. That is
 * the whole of the narrowing, and it is DERIVED and named rather than a hand-typed list that
 * silently sat three types behind the enum.
 * `src/types/__tests__/document-types.test.ts` asserts which file-backed types are creatable, so
 * adding a fourth one fails loudly instead of quietly becoming creatable — or quietly NOT becoming
 * creatable, which is how GRID sat excluded after it gained a server-side blank workbook. That
 * file always existed; what it did NOT do, until §238, was assert this narrowing at all.
 */
// PRESS is the one file-backed type the MCP can author: the server builds its starting .docx from
// the Gitwork template (§213) and `set_press_content` writes the body, so an agent asking for one
// gets what the New-document modal gives a person. DECK's bytes are a vendored slide app's own
// format and nothing here composes one. GRID's editor is parked (§246), so a workbook an agent
// wrote would have nothing to open it.
const MCP_AUTHORABLE_FILE_TYPES = ["PRESS"] as const;
const MCP_UNCREATABLE_TYPES = FILE_BACKED_DOC_TYPES.filter(
  (type) => !(MCP_AUTHORABLE_FILE_TYPES as readonly string[]).includes(type),
);

export const MCP_CREATABLE_DOCUMENT_TYPES = DOCUMENT_TYPES.filter(
  (type): type is Exclude<DocumentType, (typeof MCP_UNCREATABLE_TYPES)[number]> =>
    !(MCP_UNCREATABLE_TYPES as readonly string[]).includes(type),
);
