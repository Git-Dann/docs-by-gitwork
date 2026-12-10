import type { Metadata } from "next";
import { sessionClientName } from "@/server/session-client-name";
import { pageMetadataTitle } from "@/lib/page-title";
import { AppShell } from "@/components/app-shell";
import { DesignSystemWorkspace } from "@/components/clients/design-system/design-system-workspace";

/**
 * Names the tab after the CLIENT, not just the feature — with several client tabs
 * open, "Design System · Foundry" four times over is what made them indistinguishable.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const name = await sessionClientName(slug);
  return { title: pageMetadataTitle("Design System", name) };
}

export default async function ClientDesignSystemPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // Same lookup as generateMetadata above; AppShell syncs the tab title on the
  // client, and without this it would overwrite the server title with a
  // context-less one on hydration.
  const clientName = await sessionClientName(slug);

  return (
    <AppShell title="Design System" titleContext={clientName ?? undefined}>
      <DesignSystemWorkspace slug={slug} />
    </AppShell>
  );
}
