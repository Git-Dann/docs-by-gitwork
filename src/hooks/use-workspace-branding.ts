/**
 * Workspace branding hook — fetches and updates `/api/workspace/branding`.
 *
 * Branding lives at the workspace level so it travels with team members rather than being trapped
 * in one browser's localStorage. The shape is `src/lib/workspace-branding.ts::WorkspaceBranding`.
 *
 * Two reads of the same endpoint (CLAUDE.md §271):
 *  · `useWorkspaceBranding` — what a document RENDERS with. For Gitwork that is exactly what is
 *    stored; for another business its name, letterhead and logo are filled in. Under a public
 *    token page the page supplies the document's own workspace branding through
 *    `WorkspaceIdentityProvider`, and no request is made (the API would answer for the anonymous
 *    viewer, which is Gitwork).
 *  · `useWorkspaceBrandingSettings` — what is STORED, plus the resolved identity, for Settings.
 */

"use client";

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useProvidedDocumentBranding } from "@/components/brand/workspace-identity-context";
import type { WorkspaceBranding } from "@/lib/workspace-branding";
import type { WorkspaceIdentity } from "@/lib/workspace-identity";

export type { WorkspaceBranding } from "@/lib/workspace-branding";

interface BrandingResponse {
  branding: WorkspaceBranding;
  stored: WorkspaceBranding;
  identity: WorkspaceIdentity;
}

const BRANDING_KEY = ["workspace", "branding"] as const;

function fetchBranding(): Promise<BrandingResponse> {
  return apiFetch<BrandingResponse>("/api/workspace/branding");
}

export function useWorkspaceBranding(): Pick<UseQueryResult<WorkspaceBranding>, "data" | "isLoading" | "isError"> {
  const provided = useProvidedDocumentBranding();
  const query = useQuery({
    queryKey: BRANDING_KEY,
    queryFn: fetchBranding,
    staleTime: 30_000,
    enabled: !provided,
  });
  if (provided) return { data: provided, isLoading: false, isError: false };
  return { data: query.data?.branding, isLoading: query.isLoading, isError: query.isError };
}

export function useWorkspaceBrandingSettings() {
  return useQuery({
    queryKey: BRANDING_KEY,
    queryFn: fetchBranding,
    staleTime: 30_000,
  });
}

export function useUpdateWorkspaceBranding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<WorkspaceBranding>): Promise<BrandingResponse> => {
      return apiFetch<BrandingResponse>("/api/workspace/branding", {
        method: "PATCH",
        body: JSON.stringify(patch),
        headers: { "Content-Type": "application/json" },
      });
    },
    // Sent again once (§447): it stores whole values, so a repeat changes nothing, and the save
    // sent on leaving Settings has nowhere to show an error. The scope sends saves in
    // order, so a repeat can't land on top of a newer one.
    retry: 1,
    scope: { id: "workspace-branding" },
    onSuccess: (response) => {
      queryClient.setQueryData(BRANDING_KEY, response);
    },
  });
}
