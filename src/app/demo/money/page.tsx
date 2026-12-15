import type { Metadata } from "next";
import { DemoShell } from "@/components/demo/demo-shell";
import { DemoHqHeader } from "@/components/demo/demo-hq";
import { MoneyWorkspace } from "@/components/money/money-workspace";

export const metadata: Metadata = {
  title: "Foundry — Money demo",
  robots: { index: false, follow: false },
};

/** The real Money page (/app/money) on invented figures, so it can be checked in a browser. */
export default function DemoMoneyPage() {
  return (
    <DemoShell active="Foundry HQ" title="Foundry HQ" subtitle="Your workspace at a glance">
      <DemoHqHeader active="money" />
      <MoneyWorkspace />
    </DemoShell>
  );
}
