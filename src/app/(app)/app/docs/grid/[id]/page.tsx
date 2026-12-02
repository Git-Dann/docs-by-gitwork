import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { GridEditor } from "@/components/docs-suite/grid-editor";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { loadDocumentForViewer } from "@/server/documents-load";

export const dynamic = "force-dynamic";

/**
 * A Grid document, opened from the library.
 *
 * `notFound()` here — unlike the Blocks editor, which falls back to a client fetch — because
 * there is no second path to the document: the editor cannot render anything useful without
 * knowing which document it is editing.
 */
export default async function GridDocumentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getEffectiveUserOrNull(
    new Request("http://foundry.local", { headers: await headers() }),
  );
  const document = await loadDocumentForViewer(user, id).catch(() => null);
  if (!document || document.documentType !== "GRID") notFound();

  return (
    <AppShell title={document.title} hideContentHeader mainClassName="min-h-0 flex-1 overflow-hidden p-0">
      <GridEditor documentId={id} />
    </AppShell>
  );
}
