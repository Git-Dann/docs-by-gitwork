/**
 * Settings → Integrations: a business's own Slack, Google and GitHub (CLAUDE.md §273).
 * The browser side of /api/settings/connected-services and the connect routes.
 */
import { apiFetch } from "@/lib/api";
import type { ConnectionsExtras } from "@/lib/connection-cards";

export interface ConnectedServicesResponse {
  isGitwork: boolean;
  canManage: boolean;
  slack: {
    configured: boolean;
    connected: boolean;
    viaFoundryApp: boolean;
    teamName: string | null;
    needsReconnect: boolean;
    lastError: string | null;
  };
  google: {
    configured: boolean;
    restrictedApproved: boolean;
    connected: boolean;
    email: string | null;
    tier: 1 | 2 | null;
  };
  github: { connected: boolean; login: string | null; detail: string | null; needsReconnect: boolean; lastError: string | null };
  /** A business only (§424): the Connections cards' extra facts. Absent for Gitwork. */
  extras?: ConnectionsExtras;
}

export function getConnectedServices(): Promise<ConnectedServicesResponse> {
  return apiFetch("/api/settings/connected-services");
}

export function disconnectSlackApp(): Promise<{ disconnected: boolean }> {
  return apiFetch("/api/integrations/slack/disconnect", { method: "POST" });
}

export function disconnectBusinessGoogle(): Promise<{ disconnected: boolean }> {
  return apiFetch("/api/integrations/google/disconnect", { method: "POST" });
}

export function saveGithubToken(token: string): Promise<{ login: string; repoCount: number; repos: string[] }> {
  return apiFetch("/api/integrations/github", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
}

export function disconnectGithubToken(): Promise<{ disconnected: boolean }> {
  return apiFetch("/api/integrations/github", { method: "DELETE" });
}
