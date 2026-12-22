/**
 * Guards for writing a Press document's file (§430): what counts as a .docx, which version of the
 * file a writer last saw, and when the file may not be written at all. Shared by
 * `/api/documents/[id]/file` (PUT) and `/api/documents/[id]/cover` (POST).
 */

import { createHash } from "node:crypto";
import { unzipSync } from "fflate";

import { prisma } from "@/lib/prisma";

/**
 * The version of a stored .docx: a hash of its bytes, not `Document.updatedAt`. Renaming,
 * sharing or a status change bump `updatedAt` without touching the file, and an editor that
 * keyed on it would be told "changed elsewhere" by its own Share button.
 */
export function pressVersion(bytes: Uint8Array | null | undefined): string {
  if (!bytes || bytes.byteLength === 0) return "empty";
  return createHash("sha256").update(bytes).digest("hex").slice(0, 32);
}

/** The version an `If-Match` header names, without quotes or a weak prefix; null when absent. */
export function versionFromIfMatch(header: string | null): string | null {
  const value = header?.trim();
  if (!value || value === "*") return null;
  return value.replace(/^W\//, "").replace(/^"|"$/g, "") || null;
}

/**
 * A .docx is a zip holding `[Content_Types].xml` and `word/document.xml`. Checking only the "PK"
 * magic let any zip in (an .xlsx, a renamed archive), which then saved and failed to open for
 * everyone. Only the two entries are inflated, so a large file costs little to check.
 */
export function isDocx(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  try {
    const entries = unzipSync(bytes, {
      filter: (f) => f.name === "[Content_Types].xml" || f.name === "word/document.xml",
    });
    return "[Content_Types].xml" in entries && "word/document.xml" in entries;
  } catch {
    return false;
  }
}

/**
 * Why a document's content may not be written, or null when it may. Mirrors `updateDocument`'s
 * locks (src/server/documents.ts): out for signature (the document SENT, or a signature request
 * SENT) or fully executed (a COMPLETED request). Press writes bypassed both.
 */
export async function pressEditLock(documentId: string): Promise<string | null> {
  const doc = await prisma.document.findUnique({ where: { id: documentId }, select: { status: true } });
  const requests = await prisma.signatureRequest.findMany({
    where: { documentId, status: { in: ["SENT", "COMPLETED"] } },
    select: { status: true },
  });
  if (requests.some((r) => r.status === "COMPLETED")) {
    return "This document is fully executed and locked. Duplicate the document to create an amended revision.";
  }
  if (doc?.status === "SENT" || requests.some((r) => r.status === "SENT")) {
    return "This document is out for signature. Revoke the signature request before editing.";
  }
  return null;
}
