import { prisma } from "@/lib/prisma";
import { publicLinkForWorkspace } from "@/server/public-links";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { emailBrandFor, renderSignatureRequestEmailHtml } from "@/server/email-templates";
import { sendSmtpEmail } from "@/server/smtp";
import { sendWorkspaceEmail } from "@/server/email";
import { loadWorkspaceBrand } from "@/server/workspace-identity";
import { assertCan, canShareDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { originFrom } from "@/lib/request-origin";
import { z } from "zod";
import { requireDocumentInWorkspace } from "@/server/documents-scope";

const sendEmailSchema = z.object({
  signerId: z.string().min(1, "signerId is required"),
});

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: documentId } = await params;
    const user = await getEffectiveUserOrNull(req);
    // Emailing a signer the signing link sends the document out: the same right as creating the
    // signature request (signature-requests POST) or sharing it (§430).
    assertCan(user, canShareDocs, "send documents for signature");
    await requireDocumentInWorkspace(documentId, user);
    const body = sendEmailSchema.parse(await req.json());

    // 1. Fetch document and workspace
    const doc = await prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        documentType: true,
        clientName: true,
        owner: {
          select: {
            name: true,
          },
        },
        workspace: {
          select: {
            name: true,
          },
        },
      },
    });

    if (!doc) {
      return apiError("Document not found.", 404);
    }

    // 2. Fetch target signer
    const signer = await prisma.signatureSigner.findUnique({
      where: { id: body.signerId },
      include: {
        request: {
          include: {
            createdBy: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    });

    if (!signer || signer.request.documentId !== documentId) {
      return apiError("Signer record not found for this document.", 404);
    }

    const origin = originFrom(req);

    const clientFirstName = signer.name.trim().split(" ")[0] || signer.name;
    const documentTitle = doc.title?.trim() || doc.documentType || "Document";
    // Gitwork's email is exactly what it was; another business's carries its own name (§271).
    const { identity, docTheme } = await loadWorkspaceBrand(doc.workspaceId);
    const brand = emailBrandFor(identity, origin, docTheme);
    const senderName =
      user?.name?.trim() ||
      doc.owner?.name?.trim() ||
      signer.request.createdBy?.name?.trim() ||
      brand.name;

    // Always send the standard signature request email using the existing token.
    // Links are not single-use — the signer can open and re-open as needed.
    // On the business's own domain once verified (§423).
    const signingUrl = await publicLinkForWorkspace(doc.workspaceId, "sign", signer.accessToken, origin);

    const subject = `${documentTitle} for signature, from ${brand.name}`;
    const htmlContent = renderSignatureRequestEmailHtml({
      documentTitle,
      clientFirstName,
      signingUrl,
      senderName,
      ...(identity.isGitwork ? {} : { brand }),
    });

    // 3. Send. Gitwork keeps its own Gmail SMTP path and sender; any other business sends
    //    through its own email settings, so the mail comes from that business, not Gitwork.
    if (identity.isGitwork) {
      await sendSmtpEmail({
        to: signer.email,
        subject,
        html: htmlContent,
      });
    } else {
      const sent = await sendWorkspaceEmail({
        workspaceId: doc.workspaceId,
        to: signer.email,
        subject,
        html: htmlContent,
      });
      if (!sent.ok) return apiError(sent.error, 502);
    }

    return apiOk({
      success: true,
      message: `Email successfully delivered to ${signer.email}`,
      signingUrl,
    });
  } catch (err) {
    console.error("[Send Email API Error]", err);
    return fromError(err);
  }
}
