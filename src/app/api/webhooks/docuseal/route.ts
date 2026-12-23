/**
 * DocuSeal Webhook Endpoint.
 *
 * Listens for events from DocuSeal:
 *   - submission.completed  → Marks the whole SignatureRequest + all signers COMPLETED (safety net)
 *   - form.completed        → Marks one individual signer SIGNED; flips request to COMPLETED only
 *                             when no unsigned signers remain (the primary completion signal)
 *   - form.signed           → Alias for form.completed (same handling)
 *   - form.declined         → Marks the signer and the request DECLINED, and tells the team
 *   - form.viewed           → Marks a PENDING signer as VIEWED (idempotent, no-op if already signed)
 *
 * Idempotency: duplicate webhook deliveries for an already-SIGNED signer are detected and skipped.
 *
 * Auth: if DOCUSEAL_WEBHOOK_SECRET is set the X-Docuseal-Signature header is verified via
 * HMAC-SHA256. If it is absent, production refuses every event (401), since anyone could otherwise
 * mark a document signed; local dev and tests log a warning and carry on.
 */

import { createHmac, timingSafeEqual } from "crypto";
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { declineSignature, syncSignerPayloadToDocumentSection } from "@/server/signatures";
import { notifyDocumentEvent } from "@/server/slack-notify";
import { sendCompletionEmailsToAllSigners } from "@/server/send-completion-email";
import type { SignatureRequestStatus } from "@prisma/client";

// ─── Optional webhook signature verification ────────────────────────────────────────────────

async function verifySignature(request: NextRequest, rawBody: string): Promise<boolean> {
  const secret = process.env.DOCUSEAL_WEBHOOK_SECRET?.trim();
  if (!secret) {
    // Without a secret anyone could post a "signed" event, so production refuses every event
    // until one is set. Local dev and tests still accept them, with a warning.
    if (process.env.NODE_ENV === "production") {
      console.error("[DocuSeal Webhook] DOCUSEAL_WEBHOOK_SECRET is not set — refusing unsigned events in production.");
      return false;
    }
    console.warn("[DocuSeal Webhook] DOCUSEAL_WEBHOOK_SECRET is not set — skipping signature verification (not production).");
    return true;
  }
  const signatureHeader = request.headers.get("x-docuseal-signature") ?? "";
  if (!signatureHeader) {
    console.error("[DocuSeal Webhook] Missing X-Docuseal-Signature header.");
    return false;
  }

  const cleanHeader = signatureHeader.replace(/^sha256=/i, "").trim();
  const computedHex = createHmac("sha256", secret).update(rawBody).digest("hex");
  const computedBase64 = createHmac("sha256", secret).update(rawBody).digest("base64");

  try {
    if (cleanHeader.length === computedHex.length && timingSafeEqual(Buffer.from(cleanHeader), Buffer.from(computedHex))) {
      return true;
    }
    if (cleanHeader.length === computedBase64.length && timingSafeEqual(Buffer.from(cleanHeader), Buffer.from(computedBase64))) {
      return true;
    }
    console.error("[DocuSeal Webhook] Signature mismatch. Received:", cleanHeader);
    return false;
  } catch {
    return false;
  }
}

// ─── Signer lookup helpers ──────────────────────────────────────────────────────────────────

/** A request the workspace has already closed: a late DocuSeal completion never reopens it. */
const CLOSED_REQUEST: ReadonlySet<SignatureRequestStatus> = new Set<SignatureRequestStatus>(["REVOKED", "DECLINED", "EXPIRED"]);

/** Primary lookup: by DocuSeal-assigned submitter ID or slug (most precise). */
async function findSignerByDocuSealIds(submitterId: string, submitterSlug: string) {
  const conditions: Array<Record<string, string>> = [];
  if (submitterId) conditions.push({ docusealSubmitterId: submitterId });
  if (submitterSlug) conditions.push({ docusealSlug: submitterSlug });
  if (!conditions.length) return null;
  return prisma.signatureSigner.findFirst({
    where: { OR: conditions },
    include: { request: true },
  });
}

/** Fallback lookup: scoped to a known submission, matched by DocuSeal role or email. */
async function findSignerBySubmissionContext(
  submissionId: string,
  submitterRole: string,
  submitterEmail: string,
) {
  const roleOrEmail: Array<Record<string, string>> = [];
  if (submitterRole) roleOrEmail.push({ signerType: submitterRole });
  if (submitterEmail) roleOrEmail.push({ email: submitterEmail });
  if (!roleOrEmail.length) return null;
  return prisma.signatureSigner.findFirst({
    where: {
      request: {
        OR: [{ docusealSubmissionId: submissionId }, { id: submissionId }],
      },
      OR: roleOrEmail,
    },
    include: { request: true },
  });
}

// ─── Route handler ──────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();

    // Verify webhook signature when secret is configured
    const signatureOk = await verifySignature(request, rawBody);
    if (!signatureOk) {
      console.error("[DocuSeal Webhook] Signature verification failed — rejecting request.");
      return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401 });
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      console.error("[DocuSeal Webhook] Failed to parse JSON body.");
      return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400 });
    }

    // DocuSeal sends event_type as the primary field.
    // We do NOT fall back to data.status checks — those would incorrectly fire for
    // submission-level events whose data object also carries status === "completed".
    const eventType: string = String(payload.event_type ?? "").toLowerCase();

    const data = (payload.data && typeof payload.data === "object"
      ? payload.data
      : {}) as Record<string, unknown>;

    // submission.completed carries the submission ID in data.id
    const submissionId = String(
      data.id || data.submission_id || payload.submission_id || payload.id || "",
    );

    console.log(
      `[DocuSeal Webhook] event_type="${eventType}" submissionId="${submissionId}" data_keys="${Object.keys(data).join(",")}"`,
    );

    // ── 1. Whole submission completed ──────────────────────────────────────────────────────
    // Safety-net: marks everything COMPLETED in bulk when DocuSeal confirms all submitters done.
    // The per-signer form.completed events are the primary completion signal.
    if (eventType === "submission.completed") {
      if (submissionId) {
        const activeRequest = await prisma.signatureRequest.findFirst({
          where: {
            OR: [{ docusealSubmissionId: submissionId }, { id: submissionId }],
          },
          include: { signers: true },
        });

        if (activeRequest) {
          if (CLOSED_REQUEST.has(activeRequest.status)) {
            // Revoked, declined or expired here: DocuSeal finishing it later must not bring it
            // back as signed. The workspace's decision stands.
            console.warn(
              `[DocuSeal Webhook] submission.completed: SignatureRequest ${activeRequest.id} is ${activeRequest.status} — ignored.`,
            );
          } else if (activeRequest.status === "COMPLETED") {
            console.log(
              `[DocuSeal Webhook] SignatureRequest ${activeRequest.id} already COMPLETED — skipping.`,
            );
          } else {
            const now = new Date();
            await prisma.$transaction([
              prisma.signatureRequest.updateMany({
                where: { id: activeRequest.id, status: { notIn: [...CLOSED_REQUEST] } },
                data: { status: "COMPLETED", completedAt: now },
              }),
              prisma.signatureSigner.updateMany({
                where: { requestId: activeRequest.id, status: { not: "SIGNED" } }, // keep when each really signed
                data: { status: "SIGNED", signedAt: now },
              }),
            ]);
            console.log(
              `[DocuSeal Webhook] submission.completed: SignatureRequest ${activeRequest.id} + all signers → COMPLETED.`,
            );
            void sendCompletionEmailsToAllSigners(activeRequest.id);
          }
        } else {
          console.warn(
            `[DocuSeal Webhook] submission.completed: no SignatureRequest found for submissionId="${submissionId}".`,
          );
        }
      }
      return apiOk({ received: true, status: "completed" });
    }

    // ── 2. Individual signer signed ────────────────────────────────────────────────────────
    // Only exact event_type matches — never driven by data.status checks.
    if (eventType === "form.completed" || eventType === "form.signed") {
      const submitterId = String(data.id ?? "");
      const submitterSlug = String(data.slug ?? "");
      const submitterEmail =
        typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
      const submitterRole =
        typeof data.role === "string" ? data.role.trim().toLowerCase() : "";

      // Primary lookup: by DocuSeal submitter ID or slug
      let signer = await findSignerByDocuSealIds(submitterId, submitterSlug);

      // Fallback: scoped to the submission, matched by role or email
      if (!signer && submissionId) {
        signer = await findSignerBySubmissionContext(submissionId, submitterRole, submitterEmail);
      }

      if (!signer) {
        console.warn(
          `[DocuSeal Webhook] ${eventType}: no matching signer (submitterId="${submitterId}", slug="${submitterSlug}", role="${submitterRole}", email="${submitterEmail}").`,
        );
        return apiOk({ received: true, signerProcessed: false });
      }

      if (CLOSED_REQUEST.has(signer.request.status)) {
        console.warn(
          `[DocuSeal Webhook] ${eventType}: SignatureRequest ${signer.requestId} is ${signer.request.status} — ignored.`,
        );
        return apiOk({ received: true, signerProcessed: false });
      }

      // Idempotency: skip if signer is already in the target state
      if (signer.status === "SIGNED") {
        console.log(
          `[DocuSeal Webhook] ${eventType}: Signer ${signer.id} (${signer.name}) already SIGNED — skipping.`,
        );
        return apiOk({ received: true, signerProcessed: true });
      }

      const now = new Date();

      await prisma.$transaction(async (tx) => {
        await tx.signatureSigner.update({
          where: { id: signer.id },
          data: {
            status: "SIGNED",
            signedAt: signer.signedAt ?? now,
            ...(submitterId ? { docusealSubmitterId: submitterId } : {}),
            ...(submitterSlug ? { docusealSlug: submitterSlug } : {}),
          },
        });

        // Sync signature state directly to document's signatures section block
        await syncSignerPayloadToDocumentSection(
          tx,
          signer.request.documentId,
          { blockId: signer.signatureBlockId, role: signer.signerType, email: signer.email },
          { payload: "DOCUSEAL_SIGNED", signedName: signer.name, signedAt: signer.signedAt ?? now },
        );

        // Count remaining unsigned signers — exclude the one we just updated
        const remaining = await tx.signatureSigner.count({
          where: {
            requestId: signer.requestId,
            id: { not: signer.id },
            status: { not: "SIGNED" },
          },
        });

        if (remaining === 0) {
          await tx.signatureRequest.updateMany({
            // Still open: a revoke that landed since the read above wins.
            where: { id: signer.requestId, status: { notIn: [...CLOSED_REQUEST] } },
            data: { status: "COMPLETED", completedAt: now },
          });
          console.log(
            `[DocuSeal Webhook] ${eventType}: All signers done. SignatureRequest ${signer.requestId} → COMPLETED.`,
          );
          void sendCompletionEmailsToAllSigners(signer.requestId);
        } else {
          console.log(
            `[DocuSeal Webhook] ${eventType}: Signer ${signer.id} (${signer.name}) → SIGNED. ${remaining} signer(s) still pending.`,
          );
        }
      });

      return apiOk({ received: true, signerProcessed: true });
    }

    // ── Declined on DocuSeal's own page ────────────────────────────────────────────────────
    if (eventType === "form.declined") {
      const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
      const signer =
        (await findSignerByDocuSealIds(String(data.id ?? ""), String(data.slug ?? ""))) ??
        (submissionId
          ? await findSignerBySubmissionContext(submissionId, text(data.role).toLowerCase(), text(data.email).toLowerCase())
          : null);
      if (!signer || signer.request.status !== "SENT" || signer.status === "SIGNED" || signer.status === "DECLINED") {
        console.warn(`[DocuSeal Webhook] form.declined: nothing to decline (submissionId="${submissionId}").`);
        return apiOk({ received: true, signerProcessed: false });
      }
      const reason = text(data.decline_reason) || undefined;
      await declineSignature(signer.id, reason);
      const doc = await prisma.document.findUnique({
        where: { id: signer.request.documentId },
        select: { id: true, workspaceId: true, title: true, documentType: true },
      });
      if (doc) {
        void notifyDocumentEvent({
          workspaceId: doc.workspaceId,
          documentId: doc.id,
          documentTitle: doc.title,
          documentType: doc.documentType,
          kind: "DOC_DECLINED",
          detail: `${signer.name} declined${reason ? `: ${reason.slice(0, 200)}` : ""}`,
        });
      }
      return apiOk({ received: true, signerProcessed: true });
    }

    // ── 3. Individual signer viewed form ───────────────────────────────────────────────────
    if (eventType === "form.viewed") {
      const submitterId = String(data.id ?? "");
      const submitterSlug = String(data.slug ?? "");
      const submitterEmail =
        typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
      const submitterRole =
        typeof data.role === "string" ? data.role.trim().toLowerCase() : "";

      // Primary lookup
      let signer = await findSignerByDocuSealIds(submitterId, submitterSlug);

      // Fallback: scoped to submission by role or email
      if (!signer && submissionId) {
        signer = await findSignerBySubmissionContext(submissionId, submitterRole, submitterEmail);
      }

      if (signer) {
        // Only transition from PENDING — never overwrite SIGNED or DECLINED
        if (signer.status === "PENDING") {
          await prisma.signatureSigner.update({
            where: { id: signer.id },
            data: { status: "VIEWED" },
          });
          console.log(
            `[DocuSeal Webhook] form.viewed: Signer ${signer.id} (${signer.name}) → VIEWED.`,
          );
        } else {
          console.log(
            `[DocuSeal Webhook] form.viewed: Signer ${signer.id} already "${signer.status}" — skipping.`,
          );
        }
      } else {
        console.warn(
          `[DocuSeal Webhook] form.viewed: no matching signer (submitterId="${submitterId}", slug="${submitterSlug}", role="${submitterRole}", email="${submitterEmail}").`,
        );
      }

      return apiOk({ received: true });
    }

    // ── 4. Unhandled event — log and return 200 so DocuSeal does not retry ─────────────────
    console.log(
      `[DocuSeal Webhook] Unhandled event_type="${eventType}". Payload: ${JSON.stringify(payload)}`,
    );
    return apiOk({ received: true, eventType });
  } catch (error) {
    return fromError(error);
  }
}
