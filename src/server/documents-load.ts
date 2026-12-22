/**
 * Loading one document for a viewer, with every gate applied — in ONE place.
 *
 * Shared by the editor's API route and the server-rendered editor page. The page needs it because
 * `/app/docs/[id]` used to render a shell and nothing else: the document was fetched client-side,
 * so first paint waited on 441 kB of JS to download, parse and run before the request was even
 * made. Two copies of "which documents may this user see" is the kind of duplication that ends
 * with one of them quietly missing a gate, and a leak here would be invisible — both copies would
 * still render a document.
 *
 * ⚠️ This lives in its OWN module rather than in `server/proposals.ts`, and that is load-bearing.
 * It imports `auth/effective-user`, which pulls in next-auth and therefore `next/server`.
 * `proposals.ts` is imported by a great deal of otherwise dependency-light code, including pure
 * unit tests that run in a node environment with no Next runtime — putting this there broke 4
 * unrelated test files instantly. Keep the heavy imports behind this boundary.
 */

import { prisma } from "@/lib/prisma";
import {
  allowedDocTypesForUser,
  canViewCosts,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { documentForViewerWhere } from "@/server/documents-scope";
import { proposalInclude, serializeProposal } from "@/server/proposals";
import type { DocumentType } from "@prisma/client";
import type { ProposalDocument } from "@/types/proposal";

/**
 * Returns null for "not found" AND for "not allowed" deliberately — a developer must not be able
 * to tell that an admin document exists from the status code it produces.
 */
export async function loadDocumentForViewer(
  user: EffectiveUser | null,
  id: string,
): Promise<ProposalDocument | null> {
  // Type-agnostic: any document type is fetched by id — the editor is generic. id is a cuid.
  // In the viewer's workspace AND visible to them (§279): a private document is "not found".
  const document = await prisma.document.findFirst({
    where: await documentForViewerWhere(id, user),
    include: proposalInclude,
  });
  if (!document) return null;

  // Type gate: a developer must never open an admin doc type.
  if (user && !allowedDocTypesForUser(user).includes(document.documentType)) return null;

  // Field gate: blank costs/margins without docs.viewCosts (an API-key caller gets full).
  return serializeProposal(document, { canViewCosts: user ? canViewCosts(user) : true });
}

/**
 * The same two gates as `loadDocumentForViewer` (workspace + visibility, then document type),
 * for a route that only needs to know the document may be reached (§430). Throws a 404 for both
 * "not found" and "not allowed", so `fromError` answers it and an admin document can't be probed.
 */
export async function requireViewableDocument(
  id: string,
  user: EffectiveUser | null,
): Promise<{ id: string; documentType: DocumentType }> {
  const document = await prisma.document.findFirst({
    where: await documentForViewerWhere(id, user),
    select: { id: true, documentType: true },
  });
  if (!document || (user && !allowedDocTypesForUser(user).includes(document.documentType))) {
    throw Object.assign(new Error("Document not found"), { status: 404 });
  }
  return document;
}
