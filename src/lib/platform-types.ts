/**
 * Shapes the Platform console (/app/platform) reads. Framework-free so the client
 * component, the server module and the demo data all share them.
 */

export interface PlatformWorkspace {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  /** When its settings last changed. Sent back with a save so a stale draft is refused. */
  updatedAt: string;
  /** Gitwork's own workspace — the one the platform runs as. Changes to it need confirming. */
  isHome: boolean;
  activeMembers: number;
  modulesRestricted: boolean;
  enabledModules: string[];
  platformAiKeysAllowed: boolean;
  /** Domains whose people may sign in with Google and join as Developers. */
  allowedEmailDomains: string[];
  /** Billing (§272). Optional so older fixtures still type-check; the server always sends them. */
  billing?: PlatformWorkspaceBilling;
  /** What it has connected (CLAUDE.md §273). Only on a single business's read, not the list. */
  integrations?: PlatformIntegrationHealth;
  /** Demo Co (§366). Optional so older fixtures still type-check. */
  isDemo?: boolean;
  /** Suspended by a platform admin (§368): when, and why. Null or absent: not suspended. */
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  /** Waiting to be deleted (§420): when it was asked for, and the day it goes. Null: not leaving. */
  deletionRequestedAt?: string | null;
  deletionScheduledFor?: string | null;
}

/** Suspend a business, or lift its suspension (§368). */
export interface PlatformSuspensionUpdate {
  suspend: boolean;
  /** Required to suspend: why, for platform admins. Never shown to the business. */
  reason?: string;
  /** Demo Co needs saying twice. */
  confirmDemo?: boolean;
}

/** Plain words for the business popup's Overview: connected or not, never a credential. */
export interface PlatformIntegrationHealth {
  slack: string;
  google: string;
  github: string;
  email: string;
  ai: string;
}

/** A business's billing, as the Platform console shows it. Stripe ids are read-only. */
export interface PlatformWorkspaceBilling {
  status: "COMPLIMENTARY" | "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "LICENSED";
  planId: string | null;
  planName: string | null;
  trialEndsAt: string | null;
  pastDueSince: string | null;
  /** LICENSED only (§422): when the licence ends. Null: for good. */
  licensedUntil: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  billingSeats: number | null;
  /** "full" or "read_only" right now, from src/lib/billing-rules.ts. */
  access: "full" | "read_only";
}

/** A change to a business's billing from the Platform console. */
export interface PlatformBillingUpdate {
  planId?: string | null;
  /** true makes it complimentary (never billed); false starts a trial. */
  complimentary?: boolean;
  /** ISO date or YYYY-MM-DD. Only while it is on a trial. */
  trialEndsAt?: string | null;
  expectedUpdatedAt?: string;
}

/** A plan, as Platform → Plans lists it. */
export interface PlatformPlan {
  id: string;
  name: string;
  priceModel: "PER_SEAT" | "FLAT";
  stripePriceId: string | null;
  seatLimit: number | null;
  modules: string[];
  trialDays: number;
  isDefault: boolean;
  /** Monthly price in minor units (§421), per seat or flat. Null: not set. */
  priceMonthly: number | null;
  currency: string;
  /** /pricing and the in-app plan picker (§422). */
  public: boolean;
  description: string | null;
  features: string[];
  displayPrice: string | null;
  requiresCard: boolean;
  sortOrder: number;
  highlight: boolean;
  archivedAt: string | null;
  updatedAt: string;
  /** Businesses on it now. */
  workspaces: number;
}

export interface PlatformAuditItem {
  id: string;
  action: string;
  workspaceName: string;
  actorName: string;
  createdAt: string;
  before: unknown;
  after: unknown;
}

export interface PlatformWorkspaceUpdate {
  modulesRestricted?: boolean;
  enabledModules?: string[];
  platformAiKeysAllowed?: boolean;
  /** Required to change Gitwork's own workspace, which every Gitwork user works in. */
  confirmHome?: boolean;
  /** The business's updatedAt when the draft was opened. A newer one means someone else saved. */
  expectedUpdatedAt?: string;
}

/** One page of businesses, and how many match in total. */
export interface PlatformWorkspacePage {
  workspaces: PlatformWorkspace[];
  total: number;
  page: number;
  pageSize: number;
}

/** One page of platform activity. */
export interface PlatformAuditPage {
  entries: PlatformAuditItem[];
  total: number;
  page: number;
  pageSize: number;
}
