/**
 * Generic document operations — used by Proposals today, will host SLA / SOW / NDA / MSA / CO in
 * future sprints. Keep this file doc-type-agnostic. Proposal-specific helpers live in
 * `src/server/proposals.ts` (which we'll trim down as the new framework lands).
 */

import { randomBytes } from "node:crypto";
import { DocumentType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_PROPOSAL_METADATA } from "@/lib/default-template";
import { highestInSeries } from "@/lib/document-number";
import { proposalInclude, serializeProposal } from "@/server/proposals";
import { planChildWrites } from "@/server/documents/child-writes";
import { planSectionWrites } from "@/server/documents/section-writes";
import type { proposalUpdateSchema } from "@/server/validators";
import { documentForViewerWhere } from "@/server/documents-scope";
import {
  allowedDocTypesForUser,
  assertCan,
  canManageDocs,
  canViewCosts,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import type { z } from "zod";

// ── Document numbering ──────────────────────────────────────────────────────

const TYPE_PREFIX: Record<DocumentType, string> = {
  PROPOSAL: "PROP",
  SLA: "SLA",
  SOW: "SOW",
  MSA: "MSA",
  NDA: "NDA",
  CO: "CO",
  DSA: "DSA",
  HANDOVER: "HAND",
  REPORT: "RPT",
  BRIEF: "BRIEF",
  DECK: "DECK",
  PRESS: "PRESS",
  GRID: "GRID",
  OTHER: "DOC",
};

/** Human-readable label for each document type. Used in covers, picker UI, and emails. */
export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
  PROPOSAL: "Proposal",
  SLA: "Service Level Agreement",
  SOW: "Statement of Work",
  MSA: "Master Service Agreement",
  NDA: "Non-Disclosure Agreement",
  CO: "Change Order",
  DSA: "Data Sharing Agreement",
  HANDOVER: "Handover",
  REPORT: "Status Report",
  BRIEF: "Brief",
  DECK: "Deck",
  PRESS: "Document",
  GRID: "Spreadsheet",
  OTHER: "Document",
};

/** Short label for the cover eyebrow (`FOUNDRY // {LABEL}`). Uppercase, 3-4 chars feels best. */
export const DOCUMENT_TYPE_SHORT: Record<DocumentType, string> = {
  PROPOSAL: "PROPOSAL",
  SLA: "SLA",
  SOW: "SOW",
  MSA: "MSA",
  NDA: "NDA",
  CO: "CHANGE ORDER",
  DSA: "DSA",
  HANDOVER: "HANDOVER",
  REPORT: "STATUS REPORT",
  BRIEF: "BRIEF",
  DECK: "DECK",
  PRESS: "PRESS",
  GRID: "GRID",
  OTHER: "DOCUMENT",
};

/**
 * Allocate the next document number for a workspace × type × year, atomically.
 *
 * Uses an interactive transaction with `SELECT … FOR UPDATE` semantics (Prisma's
 * `tx.documentCounter.update({ data: { increment: 1 } })` produces an atomic UPDATE returning
 * the new row, which is sufficient to avoid two concurrent creates getting the same number).
 *
 * Format: `{PREFIX}-{yyyy}-{NNN}`  e.g. `PROP-2026-014`
 */
export async function allocateDocumentNumber(
  workspaceId: string,
  documentType: DocumentType,
  now: Date = new Date(),
): Promise<string> {
  const year = now.getFullYear();
  const prefix = TYPE_PREFIX[documentType] ?? "DOC";

  // Single-statement atomic upsert: if the (workspace, type, year) counter doesn't exist, create
  // it with nextValue=2 and claim 1. If it does exist, increment nextValue and claim the OLD
  // value. Both branches happen inside one Prisma round-trip.
  const claimed = await prisma.$transaction(async (tx) => {
    const counter = await tx.documentCounter.upsert({
      where: {
        workspaceId_documentType_year: { workspaceId, documentType, year },
      },
      update: { nextValue: { increment: 1 } },
      create: { workspaceId, documentType, year, nextValue: 2 },
      select: { nextValue: true },
    });
    // After upsert, counter.nextValue is the *new* value. The number we just claimed is one less,
    // except in the create branch where we created with nextValue=2 and claimed 1.
    return counter.nextValue - 1;
  });

  return `${prefix}-${year}-${String(claimed).padStart(3, "0")}`;
}

// ── Document-number clashes across businesses (stopgap) ──────────────────────
//
// ⚠️ `Document.documentNumber` is `@unique` across the WHOLE table, but every allocator counts per
// workspace. So a second business's first proposal is PROP-2026-001, which Gitwork already holds,
// and the create fails with P2002. The proper fix is in the schema: replace the column's
// `@unique` with `@@unique([workspaceId, documentNumber])`. That drops a constraint, so Prisma
// will refuse it in the deploy's `db push` (CLAUDE.md §2) and it has to be applied by hand first.
// Until then, every path that allocates a number creates through `createWithDocumentNumber`, which
// steps past numbers another business already holds and tries again.

/** True when a Prisma error is the unique constraint on `documentNumber`. */
export function isDocumentNumberClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  // Prisma 7 names the constraint inside the driver's own error, e.g. "Document_documentNumber_key".
  const meta = error.meta as { target?: unknown; driverAdapterError?: { cause?: { constraint?: unknown } } } | undefined;
  const target = meta?.driverAdapterError?.cause?.constraint ?? meta?.target;
  // With no name, a P2002 on a fresh create can only be the number (the share token is never set
  // at creation).
  if (target === undefined || target === null) return true;
  return JSON.stringify(target).includes("documentNumber");
}

/**
 * Move a workspace's counter for this type and year past the highest number ANY workspace holds
 * in the series, so the next `allocateDocumentNumber` returns a number that is free table-wide.
 */
export async function skipCounterPastTakenNumbers(
  workspaceId: string,
  documentType: DocumentType,
  now: Date = new Date(),
): Promise<void> {
  const year = now.getFullYear();
  const prefix = TYPE_PREFIX[documentType] ?? "DOC";
  const rows = await prisma.document.findMany({
    where: { documentNumber: { startsWith: `${prefix}-${year}-` } },
    select: { documentNumber: true },
  });
  const highest = highestInSeries(rows.map((r) => r.documentNumber), prefix, year);
  await prisma.documentCounter.updateMany({
    where: { workspaceId, documentType, year, nextValue: { lte: highest } },
    data: { nextValue: highest + 1 },
  });
}

const NUMBER_ATTEMPTS = 5;

/**
 * Allocate a number and create the document with it, retrying on a clash with a number another
 * business holds (see the note above). `create` gets the number to use and must build everything
 * that carries it (a Press file prints the number on its cover) inside the callback.
 */
export async function createWithDocumentNumber<T>(
  workspaceId: string,
  documentType: DocumentType,
  create: (documentNumber: string) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const documentNumber = await allocateDocumentNumber(workspaceId, documentType);
    try {
      return await create(documentNumber);
    } catch (error) {
      if (!isDocumentNumberClash(error) || attempt >= NUMBER_ATTEMPTS - 1) throw error;
      await skipCounterPastTakenNumbers(workspaceId, documentType);
    }
  }
}

// ── Update ───────────────────────────────────────────────────────────────
//
// Extracted from the PATCH /api/proposals/[id] route so the web editor's autosave and the
// MCP `update_document` tool call one path instead of duplicating the transaction. Throws
// (rather than returning a Response) so each caller can translate to its own response shape;
// thrown errors carry a `status` field per the `Object.assign(new Error(...), { status })`
// convention used elsewhere in src/server (see pulse-lite/leads.ts).

export async function updateDocument(
  actor: EffectiveUser | null,
  id: string,
  payload: z.infer<typeof proposalUpdateSchema>,
) {
  assertCan(actor, canManageDocs, "edit documents");
  // Cost write-protection: a user without docs.viewCosts edits non-cost parts of the
  // document but must NOT be able to wipe costs (their read is blanked). We ignore their
  // costLineItems and restore the real costing section on save.
  const showCosts = actor ? canViewCosts(actor) : true;

  // Only the caller's own workspace's document (multi-tenant Phase 2.2b): another business's id
  // reads as not found.
  // And since §279 only one the actor can see: shared people and "everyone" may edit, a private
  // document of someone else's reads as not found.
  const existing = await prisma.document.findFirst({
    where: await documentForViewerWhere(id, actor),
    include: { sections: true },
  });

  if (!existing) {
    throw Object.assign(new Error("Document not found"), { status: 404 });
  }

  // Type gate: a developer must never edit an admin doc type (mirrors the GET 404).
  if (actor && !allowedDocTypesForUser(actor).includes(existing.documentType)) {
    throw Object.assign(new Error("Document not found"), { status: 404 });
  }

  // Edit lock when document is SENT — it's mid-signature. Block any update that isn't just
  // changing status (e.g. a revoke that flips status back to DRAFT/APPROVED).
  if (existing.status === "SENT") {
    const flippingStatusOnly =
      payload.status &&
      payload.status !== "SENT" &&
      Object.keys(payload).every((k) => k === "status");
    if (!flippingStatusOnly) {
      throw Object.assign(
        new Error("This document is out for signature. Revoke the signature request before editing."),
        { status: 423 }, // 423 Locked — semantically accurate
      );
    }
  }

  // Edit lock when document has a COMPLETED signature request — all parties have executed it.
  const completedSigRequest =
    (existing as { signatureRequests?: Array<{ status: string }> })?.signatureRequests?.find(
      (r) => r.status === "COMPLETED",
    ) ??
    (await prisma.signatureRequest?.findFirst?.({
      where: { documentId: id, status: "COMPLETED" },
    }));
  if (completedSigRequest) {
    const hasContentChanges =
      payload.sections !== undefined ||
      payload.costLineItems !== undefined ||
      payload.timelinePhases !== undefined ||
      payload.title !== undefined ||
      payload.productName !== undefined ||
      payload.clientName !== undefined;

    if (hasContentChanges) {
      throw Object.assign(
        new Error(
          "This document is fully executed and locked. Duplicate the document to create an amended revision.",
        ),
        { status: 423 }, // 423 Locked — semantically accurate
      );
    }
  }

  // Protect the client's conversion signal: once a document is ACCEPTED/DECLINED (set from the
  // public page), an autosave/update carrying a client-derived status must not silently
  // downgrade it back to DRAFT/APPROVED. Only an explicit ARCHIVE may move it out of a terminal
  // state. (Same spirit as the SENT edit-lock above, but content edits stay allowed.)
  // A client id must be one of this business's clients: linking another business's client would
  // put the document in that client's library and wiki. Same check as press-suite/create.ts.
  if (
    payload.clientId &&
    !(await prisma.workspaceClient.findFirst({
      where: { id: payload.clientId, workspaceId: existing.workspaceId },
      select: { id: true },
    }))
  ) {
    throw Object.assign(new Error("Client not found"), { status: 404 });
  }

  const terminalLocked = existing.status === "ACCEPTED" || existing.status === "DECLINED";
  const nextStatus =
    terminalLocked && payload.status && payload.status !== "ARCHIVED"
      ? existing.status
      : payload.status;

  await prisma.$transaction(async (tx) => {
    await tx.document.update({
      where: { id },
      data: {
        title: payload.title,
        status: nextStatus,
        productName: payload.productName,
        clientName: payload.clientName,
        // Link/unlink a Portal client. undefined → leave untouched; null → unlink.
        clientId: payload.clientId === undefined ? undefined : payload.clientId,
        summary: payload.summary,
        version: payload.version,
        expiresAt: payload.expiresAt ? new Date(payload.expiresAt) : payload.expiresAt,
        // Only touch metadata when the caller actually sends it — an omitted metadata must
        // NOT clobber saved values (notes / sign-off flags / client / version) with template
        // defaults. Defaults are base-only; existing + payload win.
        ...(payload.metadata !== undefined
          ? {
              metadata: {
                ...DEFAULT_PROPOSAL_METADATA,
                ...(existing.metadata as Record<string, unknown> | null),
                ...payload.metadata,
              },
            }
          : {}),
        exportSettings: payload.exportSettings as unknown as Prisma.InputJsonValue | undefined,
        labels:
          payload.labels !== undefined ? (payload.labels as unknown as Prisma.InputJsonValue) : undefined,
        parentId: payload.parentId === undefined ? undefined : payload.parentId,
      },
    });

    if (payload.sections) {
      // For a no-viewCosts editor, keep the real costing section instead of their blanked
      // copy — they can't see costs, so they can't be allowed to overwrite them.
      const existingCosting = existing.sections.find((s) => s.key === "costing");

      // Section rows keep their identity across saves — see `planSectionWrites` for why that
      // matters (assets and comments were being orphaned every 900ms) and for every rule about
      // what counts as new, changed or removed. This block only executes the plan.
      const plan = planSectionWrites(existing.sections, payload.sections, {
        preserveCostingData:
          !showCosts && existingCosting ? existingCosting.data : undefined,
      });

      for (const { id: sectionId, fields } of plan.updates) {
        await tx.documentSection.update({
          where: { id: sectionId },
          data: { ...fields, data: fields.data as Prisma.InputJsonValue },
        });
      }

      if (plan.creates.length) {
        await tx.documentSection.createMany({
          data: plan.creates.map((fields) => ({
            documentId: id,
            ...fields,
            data: fields.data as Prisma.InputJsonValue,
          })),
        });
      }

      if (plan.deleteIds.length) {
        await tx.documentSection.deleteMany({ where: { id: { in: plan.deleteIds } } });
      }
    }

    if (payload.costLineItems && showCosts) {
      const existingIds = (
        await tx.costLineItem.findMany({ where: { documentId: id }, select: { id: true } })
      ).map((row) => row.id);
      const plan = planChildWrites(existingIds, payload.costLineItems, (item, index) => ({
        category: item.category,
        itemName: item.itemName,
        description: item.description,
        quantity: new Prisma.Decimal(item.quantity),
        unitCost: new Prisma.Decimal(item.unitCost),
        subtotal: new Prisma.Decimal(item.subtotal ?? item.quantity * item.unitCost),
        costKind: item.costKind,
        sortOrder: item.sortOrder ?? index,
      }));

      for (const { id: rowId, fields } of plan.updates) {
        await tx.costLineItem.update({ where: { id: rowId }, data: fields });
      }
      if (plan.creates.length) {
        await tx.costLineItem.createMany({
          data: plan.creates.map((fields) => ({ documentId: id, ...fields })),
        });
      }
      if (plan.deleteIds.length) {
        await tx.costLineItem.deleteMany({ where: { id: { in: plan.deleteIds } } });
      }
    }

    if (payload.timelinePhases) {
      // ⚠️ Reconciled, NOT deleted-and-recreated — and that is a correctness fix, not a
      // performance one. A payment-schedule row inside the costing block stores
      // `timelinePhaseId`, and `cost-breakdown-table` resolves it with
      // `phases.find(p => p.id === row.timelinePhaseId)`. Recreating the phases minted new
      // cuids, so every autosave silently broke that link: the row kept a stale id that
      // matched nothing, and the payment schedule lost its phase.
      const existingIds = (
        await tx.timelinePhase.findMany({ where: { documentId: id }, select: { id: true } })
      ).map((row) => row.id);
      const plan = planChildWrites(existingIds, payload.timelinePhases, (phase, index) => ({
        name: phase.name,
        duration: phase.duration,
        summary: phase.summary,
        deliverables: phase.deliverables as unknown as Prisma.InputJsonValue,
        sortOrder: phase.sortOrder ?? index,
        viewMode: phase.viewMode,
      }));

      for (const { id: rowId, fields } of plan.updates) {
        await tx.timelinePhase.update({ where: { id: rowId }, data: fields });
      }
      if (plan.creates.length) {
        await tx.timelinePhase.createMany({
          data: plan.creates.map((fields) => ({ documentId: id, ...fields })),
        });
      }
      if (plan.deleteIds.length) {
        await tx.timelinePhase.deleteMany({ where: { id: { in: plan.deleteIds } } });
      }
    }

    if (payload.links) {
      await tx.link.deleteMany({ where: { documentId: id } });
      await tx.link.createMany({
        data: payload.links.map((link, index) => ({
          documentId: id,
          label: link.label,
          url: link.url,
          type: link.type,
          notes: link.notes,
          sortOrder: link.sortOrder ?? index,
        })),
      });
    }

    if (payload.ctas) {
      await tx.cTA.deleteMany({ where: { documentId: id } });
      await tx.cTA.createMany({
        data: payload.ctas.map((cta, index) => ({
          documentId: id,
          role: cta.role,
          label: cta.label,
          destination: cta.destination,
          destinationType: cta.destinationType,
          sortOrder: cta.sortOrder ?? index,
        })),
      });
    }

    if (payload.assets) {
      await tx.asset.deleteMany({ where: { documentId: id } });
      await tx.asset.createMany({
        data: payload.assets.map((asset, index) => ({
          documentId: id,
          sectionId: asset.sectionId,
          type: asset.type,
          title: asset.title,
          url: asset.url,
          altText: asset.altText,
          placement: asset.placement,
          caption: asset.caption,
          size: asset.size,
          alignment: asset.alignment,
          sortOrder: asset.sortOrder ?? index,
        })),
      });
    }
  });

  const updated = await prisma.document.findFirst({
    where: { id },
    include: proposalInclude,
  });

  if (!updated) {
    throw Object.assign(new Error("Document not found after update"), { status: 404 });
  }

  // The saved document goes back to the editor: blank the costs for someone without
  // docs.viewCosts, exactly as the read does (documents-load.ts).
  return serializeProposal(updated, { canViewCosts: showCosts });
}

// ── Share tokens ───────────────────────────────────────────────────────────

/**
 * Mint a fresh share token. URL-safe base64, ~32 chars from 24 random bytes.
 * Roughly 192 bits of entropy — collision-resistant for the lifetime of the company.
 */
export function mintShareToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Enable sharing for a document. If a token already exists it's preserved (so a previously
 * distributed link keeps working when re-shared after a revoke). If no token exists, mints one.
 *
 * The returned `url` is the relative `/docs/{token}` path. When the workspace has a verified
 * custom hostname (P5.19), use `publicShareUrl()` from `@/server/custom-hostname` at the call
 * site to translate this into a fully-qualified `https://{custom-host}/{token}` instead.
 */
export async function enableDocumentShare(
  documentId: string,
): Promise<{ shareToken: string; url: string }> {
  const existing = await prisma.document.findUnique({
    where: { id: documentId },
    select: {
      shareToken: true,
      sharedAt: true,
      workspace: {
        select: { customHostname: true, customHostnameVerified: true },
      },
    },
  });

  const shareToken = existing?.shareToken ?? mintShareToken();
  await prisma.document.update({
    where: { id: documentId },
    data: {
      shareToken,
      isShared: true,
      // Stamp the first-ever share so time-to-first-open is measurable. Preserved across
      // revoke/re-enable (only set when still null) so the original send time is the anchor.
      ...(existing?.sharedAt ? {} : { sharedAt: new Date() }),
    },
  });

  // Prefer the workspace's branded subdomain when verified; otherwise fall back to the relative
  // `/docs/{token}` path that the editor resolves against `window.location.origin`.
  const customHost = existing?.workspace.customHostnameVerified
    ? existing.workspace.customHostname
    : null;
  const url = customHost ? `https://${customHost}/${shareToken}` : `/docs/${shareToken}`;

  return { shareToken, url };
}

/**
 * Revoke sharing. Token is preserved (so an audit trail / re-share is possible) but `isShared`
 * flips to false; public lookups will 404.
 */
export async function disableDocumentShare(documentId: string): Promise<void> {
  await prisma.document.update({
    where: { id: documentId },
    data: { isShared: false },
  });
}

/**
 * Resolve a token to a workspace + document. Returns null if the token is unknown or sharing has
 * been revoked. Public-facing — must not leak internal fields, so callers serialize separately.
 */
export async function findSharedDocumentByToken(token: string) {
  if (!token || token.length < 16) return null;

  return prisma.document.findFirst({
    where: { shareToken: token, isShared: true, archivedAt: null },
    include: {
      sections: { orderBy: { sortOrder: "asc" } },
      costLineItems: { orderBy: { sortOrder: "asc" } },
      timelinePhases: { orderBy: { sortOrder: "asc" } },
      assets: { orderBy: { sortOrder: "asc" } },
      links: { orderBy: { sortOrder: "asc" } },
      ctas: { orderBy: { sortOrder: "asc" } },
      workspace: { select: { id: true, name: true, branding: true } },
      client: { select: { id: true, name: true, logoUrl: true } },
    },
  });
}

// ── Workspace branding ────────────────────────────────────────────────────
// The shape and parser are pure and shared with the client: src/lib/workspace-branding.ts (§271).

export {
  EMPTY_WORKSPACE_BRANDING,
  parseWorkspaceBranding,
  type WorkspaceBranding,
} from "@/lib/workspace-branding";
