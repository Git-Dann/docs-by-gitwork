/**
 * Deleting a document — the one rule, in one place.
 *
 * `DELETE /api/proposals/[id]/delete` had the whole of it inline, so the MCP could not delete a
 * document without restating it, and a restated rule is a rule that drifts (§212). Both callers
 * now go through here, which is the point: the same thing has to happen whether a person clicks
 * Delete in Docs or an agent asks for it.
 *
 * It is a HARD delete — the row and its sections, costs, versions, views and signature records go
 * with it, by cascade. Foundry archives rather than deletes almost everywhere else (§57), and the
 * Docs UI offers Archive beside Delete for exactly that reason; this is the deliberate exception,
 * so the guard below matters more than usual.
 */

import { prisma } from "@/lib/prisma";
import { assertCan, canManageDocs, type EffectiveUser } from "@/server/auth/effective-user";
import { canManageDocumentAccess, documentVisibleWhere } from "@/server/documents-scope";

export class DocumentDeleteRefused extends Error {
  constructor(
    message: string,
    /** What the caller should do instead, so the refusal is actionable rather than a dead end. */
    readonly remedy: string,
  ) {
    super(message);
    this.name = "DocumentDeleteRefused";
  }
}

/**
 * Delete a document in the caller's workspace.
 *
 * Throws `DocumentDeleteRefused` when the document is an executed contract. That is not a
 * permission question — a Super Admin cannot delete one either — it is that a fully signed
 * document is a record of something that happened, and the signature rows go with the document on
 * cascade, so deleting it destroys the evidence of its own signing. The UI already refuses to
 * re-send a completed document for the same reason; this closes the other door.
 */
export async function deleteDocument(
  user: EffectiveUser | null,
  documentId: string,
  workspaceId: string,
): Promise<void> {
  // `assertCan`, not a bare `canManageDocs` check: a null actor is a trusted API-key call with
  // no per-user identity, which assertCan deliberately lets through. Checking the permission
  // directly would refuse it and break every server-to-server caller (§212).
  assertCan(user, canManageDocs, "delete documents");

  // Another workspace's id, or a private document of someone else's (§277), reads as missing.
  const owned = await prisma.document.findFirst({
    where: { AND: [{ id: documentId, workspaceId }, documentVisibleWhere(user)] },
    select: { id: true, title: true, ownerId: true },
  });
  if (!owned) throw new DocumentDeleteRefused("Document not found.", "Check the id.");
  // Someone it is shared with can edit it, but deleting it is for its owner and admins (§277).
  if (!canManageDocumentAccess(user, owned.ownerId)) {
    throw new DocumentDeleteRefused(
      `Only the owner of "${owned.title}" or an admin can delete it.`,
      "Ask its owner, or an admin.",
    );
  }

  const executed = await prisma.signatureRequest.findFirst({
    where: { documentId, status: "COMPLETED" },
    select: { id: true, completedAt: true },
  });
  if (executed) {
    throw new DocumentDeleteRefused(
      `"${owned.title}" has been signed and executed, so it cannot be deleted.`,
      "Archive it instead — it stays out of the library but the signed record survives.",
    );
  }

  await prisma.document.delete({ where: { id: documentId } });
}
