import type { Metadata } from "next";
import { DemoShell } from "@/components/demo/demo-shell";
import { KnowledgeDemoTabs } from "./knowledge-demo-tabs";

export const metadata: Metadata = {
  title: "Foundry — Knowledge base demo",
  robots: { index: false, follow: false },
};

/** Settings → Dispatch → Knowledge base and Library (§244, §245) on invented figures, so they can be checked in a browser. */
export default function DemoKnowledgePage() {
  return (
    <DemoShell active="Settings" title="Knowledge base" subtitle="Dispatch's second brain: what it can read, how it's connected, and when each source was last used or synced.">
      <KnowledgeDemoTabs />
    </DemoShell>
  );
}
