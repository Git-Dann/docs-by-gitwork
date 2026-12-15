import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PressEditor } from "@/components/docs-suite/press-editor";
import { PressShareControls } from "@/components/docs-suite/press-share-controls";
import { PressSuiteActions } from "@/components/docs-suite/press-suite-actions";
import { invoicePayment, readSuiteMoney } from "@/lib/press-billing";
import { canShareDocs, canUseBusinessSuite, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { loadDocumentForViewer } from "@/server/documents-load";
import { loadWorkspaceIdentity } from "@/server/workspace-identity";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * A Press document, opened from the library.
 *
 * `notFound()` here — unlike the Blocks editor, which falls back to a client fetch — because
 * there is no second path to the document: the editor cannot render anything useful without
 * knowing which document it is editing.
 */
export default async function PressDocumentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getEffectiveUserOrNull(
    new Request("http://foundry.local", { headers: await headers() }),
  );
  const document = await loadDocumentForViewer(user, id).catch(() => null);
  if (!document || document.documentType !== "PRESS") notFound();

  // Who "Email it" addresses (§342): an invoice goes to the client's accounts address when they
  // have one, anything else to their main contact. Read inside the document's own workspace.
  const pressSuite = (document.metadata as { pressSuite?: unknown } | null)?.pressSuite;
  const [client, identity] = await Promise.all([
    document.clientId
      ? prisma.workspaceClient.findFirst({
          where: { id: document.clientId, workspaceId: document.workspaceId },
          select: { invoiceEmail: true, primaryContactEmail: true, primaryContactName: true },
        })
      : null,
    loadWorkspaceIdentity(document.workspaceId),
  ]);
  const isInvoice = pressSuite === "invoice" || pressSuite === "deposit-invoice";
  const emailTo = (isInvoice ? client?.invoiceEmail || client?.primaryContactEmail : client?.primaryContactEmail) || null;

  return (
    <AppShell title={document.title} hideContentHeader mainClassName="min-h-0 flex-1 overflow-hidden p-0">
      <PressEditor
        documentId={id}
        author={user?.name ?? undefined}
        canSign={user ? canShareDocs(user) : false}
        toolbarExtra={
          <>
            {user && canUseBusinessSuite(user) ? (
              <PressSuiteActions
                documentId={id}
                pressSuite={pressSuite}
                payment={invoicePayment(document.metadata)}
                money={readSuiteMoney(document.metadata)}
                label={document.documentNumber ? `invoice ${document.documentNumber}` : "this invoice"}
              />
            ) : null}
            <PressShareControls
              documentId={id}
              canShare={user ? canShareDocs(user) : false}
              canSeeAnalytics={user ? canUseBusinessSuite(user) : false}
              initialToken={document.shareToken ?? null}
              initiallyShared={Boolean(document.isShared)}
              email={{
                to: emailTo,
                toName: emailTo && emailTo === client?.primaryContactEmail ? (client?.primaryContactName ?? null) : null,
                documentLabel: document.documentNumber ? `${document.productName ?? "Document"} ${document.documentNumber}` : document.title,
                fromName: user?.name ?? null,
                businessName: identity.companyName,
              }}
            />
          </>
        }
      />
    </AppShell>
  );
}
