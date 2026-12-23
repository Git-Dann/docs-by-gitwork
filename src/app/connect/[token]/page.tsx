import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connectLinkView, connectLinkWorkspaceId } from "@/server/integrations/connections";
import { approvalStartUrl } from "@/server/integrations/urls";
import { ConnectFlow } from "./connect-flow";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { WorkspaceIdentityProvider } from "@/components/brand/workspace-identity-context";
import { accentCssFor, loadWorkspaceBrand } from "@/server/workspace-identity";

export const dynamic = "force-dynamic";

// The URL token is the credential, so the preview says nothing about the client. It names the
// business that sent the link (§271); Gitwork's reads as before.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const { identity } = await loadWorkspaceBrand(await connectLinkWorkspaceId(token));
  const company = identity.companyName;
  return {
    title: `Connect your tools to ${company}`,
    description: identity.isGitwork ? "Connect your project tool to Gitwork's Foundry." : `Connect your project tool to ${company}.`,
    robots: { index: false, follow: false },
  };
}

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
  // The client connects to the business that sent the link (§271).
  const { identity } = await loadWorkspaceBrand(await connectLinkWorkspaceId(token));
  return (
    <WorkspaceIdentityProvider identity={identity}>
      <BrandAccentStyle css={accentCssFor(identity)} />
      <ConnectFlow token={token} view={view} approveUrl={approvalStartUrl(token)} error={typeof error === "string" ? error.slice(0, 300) : null} />
    </WorkspaceIdentityProvider>
  );
}
