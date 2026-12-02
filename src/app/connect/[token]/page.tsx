import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connectLinkView } from "@/server/integrations/connections";
import { ConnectFlow } from "./connect-flow";

export const dynamic = "force-dynamic";

// The URL token is the credential, so the preview says nothing about the client.
export const metadata: Metadata = {
  title: "Connect your tools to Gitwork",
  description: "Connect your project tool to Gitwork's Foundry.",
  robots: { index: false, follow: false },
};

/** A client's connect link for one of their tools (CLAUDE.md §193). Public; the token is the auth. */
export default async function ConnectPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const view = await connectLinkView(token);
  if (!view) notFound();
  return <ConnectFlow token={token} view={view} error={typeof error === "string" ? error.slice(0, 300) : null} />;
}
