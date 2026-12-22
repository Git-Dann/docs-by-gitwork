"use client";

/**
 * The workspace identity a server layout or token page resolved, handed to client components
 * (CLAUDE.md §271). AppShell reads the logo and product name from it; a document render under a
 * public token page reads the DOCUMENT's workspace branding from it instead of asking the API,
 * which would answer for the (anonymous) viewer and fall back to Gitwork.
 *
 * No provider: Gitwork's identity, which is what every one of these surfaces showed before.
 */

import { createContext, useContext, type ReactNode } from "react";
import type { WorkspaceBranding } from "@/lib/workspace-branding";
import { GITWORK_IDENTITY, type WorkspaceIdentity } from "@/lib/workspace-identity";
import { publicLinkUrl, type PublicLinkKind } from "@/lib/public-links";

interface WorkspaceIdentityContextValue {
  identity: WorkspaceIdentity;
  /** The branding a document renderer should use, already resolved for this workspace. */
  documentBranding?: WorkspaceBranding;
  /** The business's verified custom hostname (§423), for the links it hands clients. */
  publicHost?: string | null;
}

const WorkspaceIdentityContext = createContext<WorkspaceIdentityContextValue | null>(null);

export function WorkspaceIdentityProvider({
  identity,
  documentBranding,
  publicHost,
  children,
}: WorkspaceIdentityContextValue & { children: ReactNode }) {
  return (
    <WorkspaceIdentityContext.Provider value={{ identity, documentBranding, publicHost }}>
      {children}
    </WorkspaceIdentityContext.Provider>
  );
}

export function useWorkspaceIdentity(): WorkspaceIdentity {
  return useContext(WorkspaceIdentityContext)?.identity ?? GITWORK_IDENTITY;
}

/** The provided document branding, when a token page supplied one. */
export function useProvidedDocumentBranding(): WorkspaceBranding | undefined {
  return useContext(WorkspaceIdentityContext)?.documentBranding;
}

/**
 * Builds a public link the way the server does (§423): on the business's verified hostname when
 * it has one, else on this tab's origin, which is the link every page built before.
 */
export function usePublicLink(): (kind: PublicLinkKind, token: string) => string {
  const host = useContext(WorkspaceIdentityContext)?.publicHost ?? null;
  return (kind, token) =>
    publicLinkUrl(kind, token, {
      appOrigin: typeof window !== "undefined" ? window.location.origin : "",
      host,
    });
}
