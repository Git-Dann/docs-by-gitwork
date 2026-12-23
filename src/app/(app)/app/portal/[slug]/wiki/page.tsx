import type { Metadata } from "next";
import { sessionClientName } from "@/server/session-client-name";
import { pageMetadataTitle } from "@/lib/page-title";
import { prisma } from "@/lib/prisma";
import { pageUser } from "@/server/auth/page-user";
import { WikiWorkspace } from "@/components/clients/wiki/wiki-workspace";
import { notFound } from "next/navigation";

/**
 * Names the tab after the CLIENT, not just the feature — with several client tabs
 * open, "Wiki · Foundry" four times over is what made them indistinguishable.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const name = await sessionClientName(slug);
  return { title: pageMetadataTitle("Wiki", name) };
}

export default async function WikiPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await pageUser();
  if (!user) return null; // a link preview: the page's title and image, and nothing in it

  const client = await prisma.workspaceClient.findUnique({
    where: { workspaceId_slug: { workspaceId: user.workspaceId, slug } },
    select: { name: true },
  });

  if (!client) notFound();

  return <WikiWorkspace slug={slug} clientName={client.name} />;
}
