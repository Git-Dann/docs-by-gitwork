/** Integrations (CLAUDE.md §193, §445): what the API hands the Portal card and the connect page. */

import type { CredentialField, IntegrationProviderId } from "@/lib/integrations/providers";
import type { MatchCandidate } from "@/lib/integrations/board-match";
import type { SeenStatus, StatusPlace } from "@/lib/integrations/status-map";

export type { IntegrationProviderId };
export type IntegrationStatusId = "PENDING" | "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED";

export interface IntegrationSyncStats {
  issues: number;
  created: number;
  updated: number;
  /** Fields where both sides had changed and the client's value was kept. */
  overwritten: number;
  /** Foundry edits kept here because nothing is being sent to this tool. */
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
  /** Cards whose changes went to the tool, and changes it wouldn't take (§447). */
  sent?: number;
  refused?: number;
  /** Releases made, matched or moved (§448). */
  releases?: number;
  /** Comments brought across (§483). */
  comments?: number;
  /** What the tool calls its statuses, where those are only names (§448). */
  statuses?: SeenStatus[];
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
  /** The tool tells us of changes as they happen, and has been heard doing it (§480). */
  instant: boolean;
  linkedCount: number;
  /** Items waiting for a person to say what they are. */
  reviewCount: number;
  /** Whether Foundry's changes go back to it; null when the tool can't be written to. */
  sendChanges: boolean | null;
  /** Cards with a change the tool wouldn't take: how many, and the first few. */
  /** Where each of the tool's statuses goes; null when the tool says that itself, or none has been seen. */
  statuses: StatusPlace[] | null;
  /** Its columns are the client's own, so the team can say which is which (§481). */
  ownColumns: boolean;
  /** Its people can be matched to the team, so who's on a card follows (§484). */
  ownPeople: boolean;
  stuckCount: number;
  stuck: { taskId: string; key: string | null; title: string; reasons: string[] }[];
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

/** What a card is tied to outside Foundry, for the task drawer (§447). */
export interface CardIntegration {
  linked: { tool: string; key: string | null; url: string | null; stuck: string[]; /** The person looking may send a note there (§483). */ canSendNotes: boolean } | null;
  /** Connections an Admin could add this card to. */
  canAddTo: { id: string; tool: string; name: string }[];
}

interface ConnectLinkBase {
  provider: IntegrationProviderId;
  /** Changes on the board will be made in their tool too. */
  sends: boolean;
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
