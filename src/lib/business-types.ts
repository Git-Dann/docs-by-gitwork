/**
 * Shapes for a business's page in Platform, support access and help requests (CLAUDE.md §420).
 * Framework-free so the client components, the server modules and the tests share them.
 */

import type { PlatformWorkspace } from "@/lib/platform-types";

export interface BusinessOverview {
  workspace: PlatformWorkspace;
  /** Who owns it. `named`: a platform admin chose them; otherwise the earliest Super Admin. */
  owner: { userId: string; name: string | null; email: string; named: boolean } | null;
  /** Active members, for choosing a new owner. */
  members: { userId: string; name: string | null; email: string; role: string }[];
  counts: { members: number; clients: number; documents: number };
  seats: { used: number; limit: number | null };
  aiSpendThisMonthUsd: number;
  lastActiveAt: string | null;
  openHelpRequests: number;
  /** The support access the business has given now, if any. */
  supportGrant: { expiresAt: string; reason: string | null } | null;
  customHostname: string | null;
  customHostnameVerified: boolean;
}

export interface BusinessNote {
  id: string;
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  authorId: string | null;
  authorName: string;
}

export interface SupportGrantView {
  id: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  reason: string | null;
  grantedByName: string;
  live: boolean;
}

export interface SupportAccessLogItem {
  id: string;
  action: string;
  actorName: string;
  createdAt: string;
  target: string | null;
}

export interface SupportAccessState {
  active: SupportGrantView | null;
  history: SupportGrantView[];
  log: SupportAccessLogItem[];
}

export type HelpStatus = "OPEN" | "WAITING" | "DONE";

export interface HelpReply {
  id: string;
  body: string;
  fromPlatform: boolean;
  authorName: string;
  createdAt: string;
}

export interface HelpRequestSummary {
  id: string;
  subject: string;
  status: HelpStatus;
  createdAt: string;
  updatedAt: string;
  requesterName: string;
  requesterEmail?: string;
  workspaceId?: string;
  workspaceName?: string;
  replies: number;
}

export interface HelpRequestThread extends HelpRequestSummary {
  body: string;
  thread: HelpReply[];
}

/** What the support banner and its controls read. */
export interface SupportSessionState {
  active: boolean;
  workspaceName?: string;
  expiresAt?: string;
}
