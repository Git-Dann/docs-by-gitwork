import type { Metadata } from "next";
import { DemoShell } from "@/components/demo/demo-shell";
import { KnowledgeBasePanel } from "@/components/settings/knowledge-base-panel";

export const metadata: Metadata = {
  title: "Foundry — Knowledge base demo",
  robots: { index: false, follow: false },
};

/** Settings → Knowledge base (§244) on invented figures, so it can be checked in a browser. */
export default function DemoKnowledgePage() {
  return (
    <DemoShell active="Settings" title="Knowledge base" subtitle="Dispatch's second brain: what it can read, how it's connected, and when each source was last used or synced.">
      <KnowledgeBasePanel />
    </DemoShell>
  );
}
