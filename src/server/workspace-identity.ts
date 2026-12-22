/**
 * Server side of `workspaceIdentity` (src/lib/workspace-identity.ts, CLAUDE.md §271): load a
 * workspace's identity by id, once per request.
 *
 * Falls back to Gitwork's identity only when there is no workspace to read (no id, or a row that
 * has gone): that is what every one of these surfaces showed before, so a lookup that cannot
 * answer changes nothing.
 */

import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { brandStyleCss } from "@/lib/brand-scale";
import { docAccentHex, docThemeFontCss, resolveDocTheme, type DocTheme } from "@/lib/doc-theme";
import { EMPTY_WORKSPACE_BRANDING, parseWorkspaceBranding, type WorkspaceBranding } from "@/lib/workspace-branding";
import {
  GITWORK_IDENTITY,
  documentBrandingFor,
  workspaceIdentity,
  type WorkspaceIdentity,
} from "@/lib/workspace-identity";

export interface WorkspaceBrand {
  identity: WorkspaceIdentity;
  /** The branding a document renders with (Gitwork: exactly what is stored). */
  documentBranding: WorkspaceBranding;
  /** The document theme (§423). Always null for Gitwork. */
  docTheme: DocTheme | null;
}

export const loadWorkspaceBrand = cache(async (workspaceId: string | null | undefined): Promise<WorkspaceBrand> => {
  const ws = workspaceId
    ? await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { slug: true, name: true, branding: true },
      })
    : null;
  if (!ws) return { identity: GITWORK_IDENTITY, documentBranding: { ...EMPTY_WORKSPACE_BRANDING }, docTheme: null };
  const stored = parseWorkspaceBranding(ws.branding);
  const identity = workspaceIdentity({ slug: ws.slug, name: ws.name, branding: stored });
  return { identity, documentBranding: documentBrandingFor(identity, stored), docTheme: resolveDocTheme(identity, stored) };
});

export async function loadWorkspaceIdentity(workspaceId: string | null | undefined): Promise<WorkspaceIdentity> {
  return (await loadWorkspaceBrand(workspaceId)).identity;
}

/** The accent `<style>` body for a workspace, or null (always null for Gitwork). */
export function accentCssFor(identity: WorkspaceIdentity): string | null {
  if (identity.isGitwork || !identity.accentHex) return null;
  return brandStyleCss(identity.accentHex);
}

/**
 * The `<style>` body for a page that shows one of a business's documents (§423): the accent
 * follows the document primary colour when one is set, and the document's faces are applied
 * inside `[data-business-theme]`. Null for Gitwork, so its pages render byte for byte as before.
 */
export function documentPageCssFor(identity: WorkspaceIdentity, theme: DocTheme | null): string | null {
  if (identity.isGitwork) return null;
  const accent = docAccentHex(identity, theme);
  const parts = [accent ? brandStyleCss(accent) : null, docThemeFontCss(theme)].filter(Boolean);
  return parts.length ? parts.join("") : null;
}
