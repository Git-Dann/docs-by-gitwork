/** Integrations (CLAUDE.md §193): what the API hands the Portal card and the connect page. */

export type IntegrationProviderId = "JIRA";
export type IntegrationStatusId = "PENDING" | "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED";

export interface IntegrationSyncStats {
  issues: number;
  created: number;
  updated: number;
  /** Fields where both sides had changed and the client's value was kept. */
  overwritten: number;
  /** Foundry edits that will go back to Jira once write-back ships. */
  waitingToPush: number;
  /** The run stopped at its time budget; the next one carries on. */
  partial: boolean;
  /** Issues that couldn't be read, with the first few reasons. */
  failed: number;
  failures: string[];
}

export interface IntegrationConnectionDTO {
  id: string;
  provider: IntegrationProviderId;
  status: IntegrationStatusId;
  siteUrl: string | null;
  siteName: string | null;
  scopeKey: string | null;
  scopeName: string | null;
  connectedByName: string | null;
  connectedAt: string | null;
  connectExpiresAt: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  lastSyncStats: IntegrationSyncStats | null;
  syncing: boolean;
  linkedCount: number;
  createdAt: string;
}

export type ConnectLinkView =
  | { provider: IntegrationProviderId; clientName: string; step: "approve" }
  | { provider: IntegrationProviderId; clientName: string; step: "choose-project"; siteName: string | null }
  | { provider: IntegrationProviderId; clientName: string; step: "done"; siteName: string | null; projectName: string | null }
  | { provider: IntegrationProviderId; clientName: string; step: "expired" };

export interface ConnectProjectChoice {
  siteId: string;
  siteName: string;
  projects: Array<{ id: string; key: string; name: string }>;
}
