/**
 * A business's own page in Platform (CLAUDE.md §420): the rules, pure, so the page, the server
 * and the tests read the same ones. Framework-free.
 *
 *   - Editing a business: its name, its address (slug), its seat limit and its custom hostname.
 *     Never Gitwork's own workspace, and never Demo Co's address, which the demo looks it up by.
 *   - Who owns it: the person a platform admin named, while they are still an active member;
 *     otherwise the earliest active Super Admin.
 *   - Deleting it with 30 days' grace: who may ask, and when it goes.
 */

import { HOME_WORKSPACE_SLUG, PlatformConflictError, PlatformInputError } from "@/lib/platform-rules";

export const DELETION_GRACE_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** Addresses no business may take: Foundry's own words, and Gitwork's. */
export const RESERVED_BUSINESS_SLUGS = new Set([HOME_WORKSPACE_SLUG, "foundry", "admin", "platform", "app", "api", "demo", "www", "demo-co"]);

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])$/;

export const NOTE_MAX = 5_000;
export const HELP_SUBJECT_MAX = 140;
export const HELP_BODY_MAX = 5_000;

export interface BusinessEditInput {
  name?: string;
  slug?: string;
  /** Null clears the limit. */
  billingSeats?: number | null;
  /** Null or "" clears it. */
  customHostname?: string | null;
  expectedUpdatedAt?: string;
}

export interface BusinessEditCurrent {
  slug: string;
  name: string;
  isDemo: boolean;
  billingSeats: number | null;
  customHostname: string | null;
  updatedAt: string;
}

export interface BusinessEditPlan {
  /** Only the fields that change. */
  data: { name?: string; slug?: string; billingSeats?: number | null; customHostname?: string | null };
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/** Pure: a checked edit, or a PlatformInputError / PlatformConflictError naming what to fix. */
export function planBusinessEdit(current: BusinessEditCurrent, input: BusinessEditInput): BusinessEditPlan {
  if (current.slug === HOME_WORKSPACE_SLUG) {
    throw new PlatformInputError("Gitwork's own workspace is changed in its own Settings, not here.");
  }
  if (input.expectedUpdatedAt && Date.parse(input.expectedUpdatedAt) !== Date.parse(current.updatedAt)) {
    throw new PlatformConflictError("Someone else changed this business since you opened it. Reload to see their change.");
  }
  const data: BusinessEditPlan["data"] = {};
  if (input.name !== undefined) {
    const name = input.name.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 80) throw new PlatformInputError("Give the business a name of 2 to 80 characters.");
    if (name !== current.name) data.name = name;
  }
  if (input.slug !== undefined) {
    const slug = input.slug.trim().toLowerCase();
    if (slug !== current.slug) {
      if (current.isDemo) throw new PlatformInputError("Demo Co's address can't change: the demo finds it by that address.");
      if (!SLUG_RE.test(slug)) {
        throw new PlatformInputError("Use 2 to 40 lower-case letters, numbers and hyphens, starting and ending with a letter or number.");
      }
      if (RESERVED_BUSINESS_SLUGS.has(slug)) throw new PlatformInputError("That address is reserved. Choose another.");
      data.slug = slug;
    }
  }
  if (input.billingSeats !== undefined) {
    const seats = input.billingSeats;
    if (seats !== null && (!Number.isInteger(seats) || seats < 1 || seats > 10_000)) {
      throw new PlatformInputError("A seat limit is a whole number from 1 to 10,000, or none.");
    }
    if (seats !== current.billingSeats) data.billingSeats = seats;
  }
  if (input.customHostname !== undefined) {
    const host = (input.customHostname ?? "").trim().toLowerCase() || null;
    if (host !== current.customHostname) data.customHostname = host;
  }
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    before[k] = current[k as keyof BusinessEditCurrent];
    after[k] = v;
  }
  return { data, before, after };
}

export interface OwnerCandidate {
  userId: string;
  role: string;
  createdAt: Date | string;
}

/**
 * Pure: who owns a business. The person a platform admin named, while they are still an active
 * member; otherwise the earliest active Super Admin; null when it has none.
 * `members` is the business's ACTIVE members.
 */
export function pickOwner<T extends OwnerCandidate>(members: T[], ownerUserId: string | null): T | null {
  if (ownerUserId) {
    const named = members.find((m) => m.userId === ownerUserId);
    if (named) return named;
  }
  const supers = members
    .filter((m) => m.role === "SUPER_ADMIN")
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  return supers[0] ?? null;
}

// ─── Deletion with 30 days' grace ─────────────────────────────────────────────

export interface DeletionTarget {
  slug: string;
  isDemo: boolean;
  deletionRequestedAt: Date | string | null;
}

/** Pure: may this business be scheduled for deletion? Throws with the reason when not. */
export function assertDeletable(target: DeletionTarget, confirmSlug: string): void {
  if (target.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork's own workspace can't be deleted.");
  if (target.isDemo) throw new PlatformInputError("Demo Co is reset from its own panel, not deleted.");
  if (target.deletionRequestedAt) throw new PlatformConflictError("This business is already waiting to be deleted.");
  if ((confirmSlug ?? "").trim() !== target.slug) throw new PlatformInputError(`Type ${target.slug} to confirm.`);
}

/** Pure: the day a business asked to be deleted at `now` goes. */
export function deletionDate(now: Date): Date {
  return new Date(now.getTime() + DELETION_GRACE_DAYS * DAY);
}

/** Pure: is a scheduled deletion due? Only once its day has passed, never before. */
export function deletionDue(scheduledFor: Date | string | null | undefined, now: Date): boolean {
  if (!scheduledFor) return false;
  return new Date(scheduledFor).getTime() <= now.getTime();
}

/** Pure: "14 January 2027", for the suspended screen and the email. */
export function deletionDateLabel(when: Date | string): string {
  return new Date(when).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
}

export type RestoreBilling = { mode: "complimentary" } | { mode: "trial"; trialEndsAt: string };
