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

interface WorkspaceIdentityContextValue {
  identity: WorkspaceIdentity;
  /** The branding a document renderer should use, already resolved for this workspace. */
  documentBranding?: WorkspaceBranding;
}

const WorkspaceIdentityContext = createContext<WorkspaceIdentityContextValue | null>(null);

export function WorkspaceIdentityProvider({
  identity,
  documentBranding,
  children,
}: WorkspaceIdentityContextValue & { children: ReactNode }) {
  return (
    <WorkspaceIdentityContext.Provider value={{ identity, documentBranding }}>{children}</WorkspaceIdentityContext.Provider>
  );
}

export function useWorkspaceIdentity(): WorkspaceIdentity {
  return useContext(WorkspaceIdentityContext)?.identity ?? GITWORK_IDENTITY;
}

/** The provided document branding, when a token page supplied one. */
export function useProvidedDocumentBranding(): WorkspaceBranding | undefined {
  return useContext(WorkspaceIdentityContext)?.documentBranding;
}
