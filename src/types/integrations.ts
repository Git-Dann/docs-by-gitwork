/** Integrations (CLAUDE.md §193, §445): what the API hands the Portal card and the connect page. */

import type { CredentialField, IntegrationProviderId } from "@/lib/integrations/providers";
import type { MatchCandidate } from "@/lib/integrations/board-match";

export type { IntegrationProviderId };
export type IntegrationStatusId = "PENDING" | "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED";

export interface IntegrationSyncStats {
  issues: number;
  created: number;
  updated: number;
  /** Fields where both sides had changed and the client's value was kept. */
  overwritten: number;
  /** Foundry edits that will go back to the tool once write-back ships. */
  waitingToPush: number;
  /** The run stopped at its time budget; the next one carries on. */
  partial: boolean;
  /** Items that couldn't be read, with the first few reasons. */
  failed: number;
  failures: string[];
  /** Linked to a card that was already on the board. Absent on runs from before §445, as are the rest. */
  matched?: number;
  /** New questions for a person. */
  toReview?: number;
  notes?: string[];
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
  /** Items waiting for a person to say what they are. */
  reviewCount: number;
  createdAt: string;
}

export interface IntegrationProviderOption {
  id: IntegrationProviderId;
  /** Why it can't be added right now, or null when it can. */
  unavailable: string | null;
}

export interface IntegrationsResponse {
  connections: IntegrationConnectionDTO[];
  providers: IntegrationProviderOption[];
}

export interface IntegrationReviewDTO {
  id: string;
  externalKey: string | null;
  url: string | null;
  title: string;
  description: string | null;
  status: string;
  dueDate: string | null;
  reason: string;
  candidates: MatchCandidate[];
}

export interface IntegrationReviewPage {
  reviews: IntegrationReviewDTO[];
  total: number;
  page: number;
  pageSize: number;
}

export type ReviewDecision = { id: string; action: "link"; taskId: string } | { id: string; action: "create" | "skip" };

export interface ReviewOutcome {
  linked: number;
  created: number;
  skipped: number;
  failed: { id: string; title: string; message: string }[];
}

interface ConnectLinkBase {
  provider: IntegrationProviderId;
  clientName: string;
}

export type ConnectLinkView = ConnectLinkBase &
  (
    | { step: "approve" }
    | { step: "credentials"; fields: CredentialField[] }
    | { step: "choose-scope" }
    | { step: "done"; scopeName: string | null }
    | { step: "expired" }
  );

export interface ConnectScopeGroup {
  id: string;
  name: string;
  scopes: { id: string; name: string }[];
}
