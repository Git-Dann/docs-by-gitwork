/**
 * Who inside the workspace may open a document (§275): read it, and change it.
 *
 * The rule itself (who sees what) lives in `documents-scope.ts`, next to the workspace guard every
 * Docs route already runs, so a route cannot check one and forget the other. This module is the
 * part that writes: setting a document's visibility and the people it is shared with, and the
 * list of people it can be shared with.
 */

import type { DocumentVisibility } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import {
  canManageDocumentAccess,
  docsWorkspaceId,
  documentForViewerWhere,
  requireDocumentManager,
  type DocsViewer,
} from "@/server/documents-scope";
import { isExternalRole } from "@/types/auth";

export type DocumentAccessPerson = { userId: string; name: string; avatarUrl: string | null };

export type DocumentAccessState = {
  visibility: DocumentVisibility;
  owner: DocumentAccessPerson;
  /** The people it is shared with by name. Empty unless visibility is SHARED. */
  members: DocumentAccessPerson[];
  /** Whether this viewer may change any of it (owner, Admin, Super Admin). */
  canManage: boolean;
  /** Everyone it could be shared with: the workspace's active, internal members, minus the owner. */
  people: DocumentAccessPerson[];
};

function person(user: { id: string; name: string | null; email: string; avatarUrl: string | null }): DocumentAccessPerson {
  // avatarUrl is the short served path (/api/avatars/<id>), never a data: blob (see lib/avatar.ts).
  return { userId: user.id, name: user.name?.trim() || user.email, avatarUrl: user.avatarUrl };
}

/**
 * The people a document can be shared with: active members of its workspace who work here.
 * Guests are left out on purpose: a client's account must never be handed an internal document
 * by a click, and they have no Docs access to open it with anyway.
 */
async function shareablePeople(workspaceId: string, excludeUserId: string): Promise<DocumentAccessPerson[]> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { role: true, user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });
  return members
    .filter((m) => !isExternalRole(m.role) && m.user.id !== excludeUserId)
    .map((m) => person(m.user))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getDocumentAccess(id: string, viewer: DocsViewer): Promise<DocumentAccessState | null> {
  const doc = await prisma.document.findFirst({
    where: await documentForViewerWhere(id, viewer),
    select: {
      workspaceId: true,
      ownerId: true,
      visibility: true,
      owner: { select: { id: true, name: true, email: true, avatarUrl: true } },
      members: {
        select: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!doc) return null;
  const canManage = canManageDocumentAccess(viewer, doc.ownerId);
  return {
    visibility: doc.visibility,
    owner: person(doc.owner),
    members: doc.visibility === "SHARED" ? doc.members.map((m) => person(m.user)) : [],
    canManage,
    // Only someone who can change the list needs the roster; nobody else gets a member list.
    people: canManage ? await shareablePeople(doc.workspaceId, doc.ownerId) : [],
  };
}

/**
 * Set a document's visibility, and for SHARED the people it is shared with. Replaces the whole
 * list in one transaction, which is also what keeps one row per person without a unique
 * constraint (see the DocumentMember model). Ids that are not active, internal members of the
 * document's workspace are refused rather than silently dropped, so the caller learns its list was
 * wrong. Leaving SHARED clears the list.
 */
export async function setDocumentAccess(
  id: string,
  viewer: DocsViewer,
  input: { visibility: DocumentVisibility; memberIds: string[] },
): Promise<DocumentAccessState> {
  const doc = await requireDocumentManager(id, viewer, "change who can see it");
  const workspaceId = await docsWorkspaceId(viewer);

  const wanted = input.visibility === "SHARED" ? [...new Set(input.memberIds)].filter((u) => u !== doc.ownerId) : [];
  if (wanted.length > 0) {
    const allowed = new Set((await shareablePeople(workspaceId, doc.ownerId)).map((p) => p.userId));
    const unknown = wanted.filter((u) => !allowed.has(u));
    if (unknown.length > 0) {
      throw Object.assign(new Error("Some of those people aren't in this workspace."), { status: 400 });
    }
  }
  if (input.visibility === "SHARED" && wanted.length === 0) {
    throw Object.assign(new Error("Choose at least one person to share it with."), { status: 400 });
  }

  await prisma.$transaction([
    prisma.document.update({ where: { id: doc.id }, data: { visibility: input.visibility } }),
    prisma.documentMember.deleteMany({ where: { documentId: doc.id } }),
    ...(wanted.length > 0
      ? [
          prisma.documentMember.createMany({
            data: wanted.map((userId) => ({ documentId: doc.id, userId, addedById: viewer?.id ?? null })),
          }),
        ]
      : []),
  ]);

  const state = await getDocumentAccess(doc.id, viewer);
  if (!state) throw Object.assign(new Error("Document not found"), { status: 404 });
  return state;
}

/**
 * Star or unstar a document for one person (§275). Stars used to be one flag for the whole team.
 * Delete-then-create keeps one row per person without a unique constraint.
 */
export async function setDocumentFavorite(documentId: string, userId: string, isFavorite: boolean): Promise<void> {
  await prisma.$transaction([
    prisma.documentFavorite.deleteMany({ where: { documentId, userId } }),
    ...(isFavorite ? [prisma.documentFavorite.create({ data: { documentId, userId } })] : []),
  ]);
}
