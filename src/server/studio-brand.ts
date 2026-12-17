// The brand Studio draws with, built on the server (§407). The Studio page builds it in the browser
// from the selected client's design system (brand.tsx); the MCP's Studio tools need the same brand to
// seed a template, re-skin a design or run the brand checks, so this reads the same tokens and runs
// the same pure builder (brand-core.ts). No client = the workspace's own house brand.
//
// Rules: the `studio` permission, the caller's workspace, and access to the client (via
// getClientDesignSystem, which checks scope).

import { prisma } from "@/lib/prisma";
import { canUseStudio, ForbiddenError, NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { getClientDesignSystem, listClientsWithDesignSystem, type DesignSystemClient } from "@/server/design-system";
import { GITWORK_BRAND, buildBrand, type StudioBrand } from "@/components/studio/brand-core";

function assertStudio(user: EffectiveUser): void {
  if (!canUseStudio(user)) throw new ForbiddenError("Studio permission required");
}

/** The brands Studio can draw in: the house brand, then every client with a design system. */
export async function listStudioBrands(user: EffectiveUser): Promise<DesignSystemClient[]> {
  assertStudio(user);
  return listClientsWithDesignSystem(user);
}

/** A client's Studio brand by id. A client with no design system draws in the house brand, and says so. */
export async function studioBrandForClientId(user: EffectiveUser, clientId: string | null): Promise<{ brand: StudioBrand; hasDesignSystem: boolean }> {
  assertStudio(user);
  if (!clientId) return { brand: GITWORK_BRAND, hasDesignSystem: false };
  const client = await prisma.workspaceClient.findFirst({
    where: { id: clientId, workspaceId: user.workspaceId },
    select: { id: true, slug: true, name: true, logoUrl: true },
  });
  if (!client) throw new NotFoundError("Client not found");
  const ds = await getClientDesignSystem(user, client.id);
  if (!ds.tokens) return { brand: GITWORK_BRAND, hasDesignSystem: false };
  return { brand: buildBrand(ds.tokens, ds.tokens.clientName || client.name, client.slug, client.logoUrl ?? null), hasDesignSystem: true };
}
