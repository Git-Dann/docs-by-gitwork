import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PressEditor } from "@/components/docs-suite/press-editor";
import { PressShareControls } from "@/components/docs-suite/press-share-controls";
import { PressSuiteActions } from "@/components/docs-suite/press-suite-actions";
import { canShareDocs, canUseBusinessSuite, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { loadDocumentForViewer } from "@/server/documents-load";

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

  return (
    <AppShell title={document.title} hideContentHeader mainClassName="min-h-0 flex-1 overflow-hidden p-0">
      <PressEditor
        documentId={id}
        author={user?.name ?? undefined}
        toolbarExtra={
          <>
            {user && canUseBusinessSuite(user) ? (
              <PressSuiteActions
                documentId={id}
                pressSuite={(document.metadata as { pressSuite?: unknown } | null)?.pressSuite}
              />
            ) : null}
            <PressShareControls
              documentId={id}
              canShare={user ? canShareDocs(user) : false}
              canSeeAnalytics={user ? canUseBusinessSuite(user) : false}
              initialToken={document.shareToken ?? null}
              initiallyShared={Boolean(document.isShared)}
            />
          </>
        }
      />
    </AppShell>
  );
}
