import { DOCUMENT_TYPES, type DocumentType } from "@/types/proposal";

/**
 * Which document types an MCP client may create: PRESS only (§409).
 *
 * Its own module so a test can read it: `handler.ts` pulls in Prisma, next-auth and the whole
 * server tree, and a node test that only wants this one list should not have to boot any of it.
 * `src/types/__tests__/document-types.test.ts` pins it.
 */
// Since §409 the MCP makes PRESS only, as Docs' own New document does (§341): Blocks documents can
// no longer be started anywhere, so an agent making one would hand back a document of a kind the
// team has stopped using. DECK's bytes are a vendored slide app's own format and nothing here
// composes one. GRID's editor is parked (§247). Older documents of every type still list and open.
export const MCP_CREATABLE_DOCUMENT_TYPES = ["PRESS"] as const satisfies readonly DocumentType[];

/** Every type the MCP will NOT make, derived so a new type lands on this side until someone decides. */
export const MCP_UNCREATABLE_DOCUMENT_TYPES = DOCUMENT_TYPES.filter((type) => type !== "PRESS");
