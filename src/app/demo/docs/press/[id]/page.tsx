import type { Metadata } from "next";
import { DemoPressView } from "@/components/demo/demo-press-view";

export const metadata: Metadata = {
  title: "Foundry · Press document",
  robots: { index: false, follow: false },
};

export default async function DemoPressPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DemoPressView id={id} />;
}
