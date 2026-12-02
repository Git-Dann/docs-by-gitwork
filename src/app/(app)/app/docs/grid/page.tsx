import { AppShell } from "@/components/app-shell";
import { GridEditor } from "@/components/docs-suite/grid-editor";

export const dynamic = "force-dynamic";

/** Grid — the spreadsheet editor in the Docs suite. */
export default function GridPage() {
  return (
    <AppShell title="Grid" hideContentHeader mainClassName="min-h-0 flex-1 overflow-hidden p-0">
      <GridEditor />
    </AppShell>
  );
}
