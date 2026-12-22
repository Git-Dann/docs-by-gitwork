/**
 * The server side of public links on a business's own domain (§423). See `src/lib/public-links.ts`.
 */

import { prisma } from "@/lib/prisma";
import { publicLinkUrl, verifiedPublicHost, type PublicLinkKind } from "@/lib/public-links";

/**
 * The verified custom hostname for a workspace, or null. Never throws: a failed read gives the
 * app's own origin, which is what every link was before.
 */
export async function loadPublicHost(workspaceId: string | null | undefined): Promise<string | null> {
  if (!workspaceId) return null;
  try {
    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { customHostname: true, customHostnameVerified: true },
    });
    return verifiedPublicHost(ws);
  } catch {
    return null;
  }
}

/** One public link for a workspace's record, on its own domain when it has one. */
export async function publicLinkForWorkspace(
  workspaceId: string | null | undefined,
  kind: PublicLinkKind,
  token: string,
  appOrigin: string,
): Promise<string> {
  return publicLinkUrl(kind, token, { appOrigin, host: await loadPublicHost(workspaceId) });
}
