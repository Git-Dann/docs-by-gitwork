import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { documentHref, isFileBacked } from "@/lib/document-href";
import { ProposalEditorLayout } from "@/components/proposals/proposal-editor-layout";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { loadDocumentForViewer } from "@/server/documents-load";

interface ProposalEditorPageProps {
  params: Promise<{ id: string }>;
}

// The document is read per-request against the signed-in user's own gates, so this can never be
// cached or statically rendered.
export const dynamic = "force-dynamic";

/**
 * The editor page now LOADS the document rather than only naming it.
 *
 * It used to render a shell and an id, and the client fetched `/api/proposals/[id]` after mount.
 * That put the whole document behind the JS: 441 kB had to download, parse and execute before the
 * request was even made, so first paint was a spinner on a fast connection and a long one on a
 * slow link. Passing it as `initialProposal` seeds the React Query cache, so the first render
 * already has the document.
 *
 * It is deliberately NOT fatal if this returns null — `notFound()` here would mean the editor
 * could only ever open documents this path can see, and the client fetch already renders the
 * correct not-found state for a bad id. A null simply falls back to the old behaviour.
 */
export default async function ProposalEditorPage({ params }: ProposalEditorPageProps) {
  const { id } = await params;
  const user = await getEffectiveUserOrNull(
    new Request("http://foundry.local", { headers: await headers() }),
  );
  const initialProposal = await loadDocumentForViewer(user, id).catch(() => null);

  // A file-backed document has no sections, so Blocks would render a scaffold of empty blocks
  // over a .docx or a workbook it cannot see — and saving would write sections onto it. Send it
  // to its own editor instead of trusting every link in the product to be right (§237).
  if (isFileBacked(initialProposal?.documentType)) {
    redirect(documentHref({ id, documentType: initialProposal.documentType }));
  }

  return (
    <AppShell
      title="Document Editor"
      hideContentHeader
      mainClassName="min-h-0 flex-1 overflow-auto p-5 sm:p-6 lg:px-8 lg:py-6"
    >
      <ProposalEditorLayout proposalId={id} initialProposal={initialProposal} />
    </AppShell>
  );
}
