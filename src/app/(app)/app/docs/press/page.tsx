import { AppShell } from "@/components/app-shell";
import { PressEditor } from "@/components/docs-suite/press-editor";

export const dynamic = "force-dynamic";

/**
 * Press — the Word-compatible editor in the Docs suite.
 *
 * A blank document for now; opening an existing one happens through the editor's own File → Open
 * until Press documents are persisted against a Foundry record.
 */
export default function PressPage() {
  return (
    <AppShell
      title="Press"
      hideContentHeader
      mainClassName="min-h-0 flex-1 overflow-hidden p-0"
    >
      <PressEditor />
    </AppShell>
  );
}
