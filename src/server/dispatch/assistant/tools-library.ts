/**
 * Dispatch reads its library (§245): files Super Admins upload in Settings → Knowledge base, and
 * links they add as sources of truth (§303).
 * A file marked "Admins" is read only for Admins and Super Admins, and never in a Slack channel;
 * one marked "Everyone at Gitwork" is read for anyone who can use Dispatch. One tied to a client
 * is read only for someone who can open that client; in a Slack channel, only on that client's own.
 */

import { z } from "zod";
import { asSource } from "@/lib/dispatch/prompt";
import { canReadForAudience, KIND_LABEL, type LibraryKind } from "@/lib/dispatch/library";
import { libraryTitles, noteCited, readLibraryPassages, searchLibrary, type LibraryReader } from "@/server/dispatch/library";
import { assertStillAllowed, type DispatchScope } from "./scope";
import type { DispatchTool } from "./tools";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
function tool<S extends z.ZodTypeAny>(t: DispatchTool<S>): DispatchTool {
  return t as unknown as DispatchTool;
}

/** Whether admin-only files are in reach for this person, here. */
const adminFiles = (scope: DispatchScope) => canReadForAudience("admins", { isAdmin: !!scope.isAdmin, inChannel: !!scope.inChannel });

/**
 * Who's reading, for the library. A client's own source of truth is read when the person can open
 * that client (the same check every client tool makes); in a channel, only the channel's client.
 */
export function readerFor(scope: DispatchScope): LibraryReader {
  return {
    allowAdmins: adminFiles(scope),
    clientId: scope.client.id,
    canOpen: async (clientId) => {
      if (clientId === scope.client.id) return true;
      if (scope.inChannel) return false;
      try {
        await assertStillAllowed(scope.user, clientId);
        return true;
      } catch {
        return false;
      }
    },
  };
}

const where = (sourceUrl: string | null) => (sourceUrl ? `, from ${sourceUrl}` : "");

const librarySearch = tool({
  name: "library_search",
  description:
    "Search Dispatch's library for passages about something: files Gitwork uploaded (policies, contracts, price lists, manuals, handbooks, spreadsheets) and web pages saved as sources of truth (API docs, specs, a client's own documentation). Returns quotable passages with the title, id and, for a web page, its address; read more with library_read. Leave query empty to list what's in the library.",
  input_schema: obj({ query: { type: "string", description: "What to look for, e.g. 'holiday carry over' or 'Wedge day rate'." } }),
  schema: z.object({ query: z.string().max(200).optional() }).strict(),
  status: "Searching the library",
  async run(scope, { query }) {
    const reader = readerFor(scope);
    if (!query?.trim()) {
      const files = await libraryTitles(scope.user.workspaceId, reader);
      if (!files.length) return { text: "The library is empty, or has nothing this person can read." };
      return {
        text: asSource(
          "library",
          "list",
          files.map((f) => `- [${f.id}] ${f.title} (${KIND_LABEL[f.kind as LibraryKind] ?? f.kind}${where(f.sourceUrl)}${f.group ? `, group: ${f.group}` : ""}, ${f.updatedAt.toISOString().slice(0, 10)})`).join("\n"),
        ),
      };
    }
    const hits = await searchLibrary(scope.user.workspaceId, query, reader);
    if (!hits.length) return { text: `Nothing in the library mentions "${query}".` };
    void noteCited(hits.slice(0, 3).map((h) => h.fileId));
    return {
      text: hits.map((h) => asSource("library", `${h.fileId}#${h.position}`, `${h.title} (part ${h.position + 1}${where(h.sourceUrl)})\n${h.snippet}`)).join("\n"),
      sources: [...new Map(hits.map((h) => [h.fileId, h])).values()]
        .slice(0, 4)
        .map((h) => ({ kind: "file" as const, id: h.fileId, label: h.title, ...(h.sourceUrl ? { href: h.sourceUrl } : {}) })),
    };
  },
});

const libraryRead = tool({
  name: "library_read",
  description:
    "Read a library file's text from library_search, by its id, about 8,000 characters at a time. Pass `from` (a part number, starting at 1) to read further on.",
  input_schema: obj({ id: { type: "string" }, from: { type: "integer", minimum: 1 } }, ["id"]),
  schema: z.object({ id: z.string().min(1).max(40), from: z.number().int().min(1).max(100_000).optional() }).strict(),
  status: "Reading a library file",
  codeSized: true,
  async run(scope, { id, from }) {
    const got = await readLibraryPassages(scope.user.workspaceId, id, readerFor(scope), (from ?? 1) - 1);
    if (!got) return { text: "That file isn't in the library, or isn't one this person can read.", isError: true };
    if (!got.text) return { text: `${got.file.title} has no more text${got.file.statusDetail ? ` (${got.file.statusDetail})` : ""}.` };
    void noteCited([id]);
    const more = got.to + 1 < got.total ? `\n\n(Parts ${got.from + 1}–${got.to + 1} of ${got.total}. Read on with from: ${got.to + 2}.)` : `\n\n(The end: part ${got.total} of ${got.total}.)`;
    return {
      text: asSource("library", id, `${got.file.title} (${got.file.sourceUrl ?? got.file.fileName})\n\n${got.text}${more}`),
      sources: [{ kind: "file", id, label: got.file.title, ...(got.file.sourceUrl ? { href: got.file.sourceUrl } : {}) }],
    };
  },
});

export const LIBRARY_TOOLS: readonly DispatchTool[] = [librarySearch, libraryRead];
