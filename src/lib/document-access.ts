/**
 * Docs visibility, the pure part (§277): no Prisma client, no Next runtime, so the list
 * serializer in `server/proposals.ts` (imported by plain unit tests) and the browser can both use
 * it. The query side of the rule lives in `server/documents-scope.ts`.
 */

import type { Prisma } from "@prisma/client";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { isAtLeast } from "@/types/auth";
import type { DocumentAccess, DocumentVisibility } from "@/types/proposal";

/**
 * Who is asking, as far as Docs access is concerned. Null is the workspace API key, a trusted
 * server-to-server caller with no person behind it, which sees every document in its workspace
 * exactly as it always has.
 */
export type DocsViewer = Pick<EffectiveUser, "id" | "workspaceId" | "role"> | null;

/**
 * Admins and Super Admins see every document in the workspace, whatever its visibility (Dan,
 * 10 Dec 2026). Everyone else sees their own, the ones set to everyone, and the ones shared with
 * them (§277). The API key (null) sees everything, as it always has.
 */
export function seesEveryDocument(user: DocsViewer): boolean {
  return !user || isAtLeast(user.role, "ADMIN");
}

/** The documents a person can reach on their own account, admin or not (§277). */
export function documentReachWhere(userId: string): Prisma.DocumentWhereInput {
  return {
    OR: [
      { ownerId: userId },
      { visibility: "WORKSPACE" },
      { visibility: "SHARED", members: { some: { userId } } },
    ],
  };
}

/**
 * The visibility half of every Docs query: `{}` for someone who sees everything, otherwise the
 * reach rule. AND it with the rest of the `where`; never spread it, or its `OR` overwrites a
 * search's `OR` and the filter silently disappears.
 */
export function documentVisibleWhere(user: DocsViewer): Prisma.DocumentWhereInput {
  return seesEveryDocument(user) ? {} : documentReachWhere(user!.id);
}

/**
 * Changing who can see a document, archiving it and deleting it belong to its owner, and to
 * Admins and Super Admins. People it is shared with can edit it but not do these (§277).
 */
export function canManageDocumentAccess(user: DocsViewer, ownerId: string): boolean {
  return seesEveryDocument(user) || user!.id === ownerId;
}

/**
 * The same rule for a row already in memory, for a list that was loaded for another purpose (the
 * Portal client page derives the client from all its documents, then shows only the visible ones).
 * `members` is the row's DocumentMember user ids.
 */
export function rowVisibleTo(
  viewer: DocsViewer,
  row: { ownerId: string; visibility: DocumentVisibility; members?: Array<{ userId: string }> },
): boolean {
  if (seesEveryDocument(viewer) || row.ownerId === viewer!.id || row.visibility === "WORKSPACE") return true;
  return row.visibility === "SHARED" && (row.members ?? []).some((m) => m.userId === viewer!.id);
}

/**
 * How a viewer comes to see a document, for the card's label and the library's rail:
 * - `owner`: they made it;
 * - `workspace`: it is set to everyone;
 * - `shared`: it is shared with them by name;
 * - `admin`: none of those; they see it only because they are an Admin or Super Admin.
 */
export function documentAccessFor(
  viewerId: string | null,
  doc: { ownerId: string; visibility: DocumentVisibility; sharedWithViewer: boolean },
): DocumentAccess {
  if (viewerId && doc.ownerId === viewerId) return "owner";
  if (doc.visibility === "WORKSPACE") return "workspace";
  if (doc.visibility === "SHARED" && doc.sharedWithViewer) return "shared";
  return "admin";
}

/** The card's visibility label: "Only you" / "Only Harry" / "Shared with 2" / "Everyone". */
export function visibilityLabel(
  doc: { visibility?: DocumentVisibility; sharedWithCount?: number; access?: DocumentAccess; ownerName?: string | null },
): string {
  switch (doc.visibility) {
    case "WORKSPACE":
      return "Everyone";
    case "SHARED": {
      const n = doc.sharedWithCount ?? 0;
      return `Shared with ${n}`;
    }
    default: {
      if (doc.access === "owner" || !doc.access) return "Only you";
      const first = doc.ownerName?.trim().split(/\s+/)[0];
      return first ? `Only ${first}` : "Private";
    }
  }
}

/**
 * Dispatch's document reads (§277). In a direct message it answers as the asker, so it sees what
 * they see. In a channel the answer is read by everyone there, whatever they can open, so it only
 * mentions documents set to everyone: a private or named-share document's title must not reach a
 * room through the assistant.
 */
export function dispatchDocumentWhere(user: DocsViewer, inChannel: boolean | undefined): Prisma.DocumentWhereInput {
  return inChannel ? { visibility: "WORKSPACE" } : documentVisibleWhere(user);
}
