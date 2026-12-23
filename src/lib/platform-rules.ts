/**
 * The Platform console's change rules — pure, so the server (src/server/platform) and
 * the demo (src/lib/demo/demo-platform.ts) apply exactly the same ones.
 */

import { WORKSPACE_MODULE_IDS } from "@/lib/workspace-modules";
import type { PlatformBillingUpdate, PlatformWorkspace, PlatformWorkspacePage, PlatformWorkspaceUpdate } from "@/lib/platform-types";
import { isLooseEmail } from "@/lib/linear-text";

/**
 * Gitwork's own workspace. Mirrors DEFAULT_WORKSPACE_SLUG in src/server/proposals.ts,
 * which this file can't import (it is server-only); a test keeps the two equal.
 */
export const HOME_WORKSPACE_SLUG = "gitwork";

export class PlatformInputError extends Error {
  status = 400;
}

/** Someone else saved this business after the draft was opened. */
export class PlatformConflictError extends Error {
  status = 409;
}

interface CurrentSettings {
  slug: string;
  modulesRestricted: boolean;
  enabledModules: string[];
  platformAiKeysAllowed: boolean;
  /** ISO time it last changed, when known. */
  updatedAt?: string;
}

/**
 * Pure: what `input` would change on `current`, or a PlatformInputError saying why it
 * is refused. Separate from the write so the rules are testable without a database.
 */
export function planWorkspaceUpdate(current: CurrentSettings, input: PlatformWorkspaceUpdate) {
  // Two people with the same business open: the second save would silently undo the
  // first. Refuse it and let them see what changed.
  if (
    input.expectedUpdatedAt &&
    current.updatedAt &&
    Date.parse(input.expectedUpdatedAt) !== Date.parse(current.updatedAt)
  ) {
    throw new PlatformConflictError("Someone else changed this business since you opened it. Reload to see their change.");
  }
  const unknown = (input.enabledModules ?? []).filter((id) => !WORKSPACE_MODULE_IDS.includes(id));
  if (unknown.length) throw new PlatformInputError(`Unknown module: ${unknown.join(", ")}`);

  const next = {
    modulesRestricted: input.modulesRestricted ?? current.modulesRestricted,
    // De-duplicated and kept in catalogue order, so two saves of the same choice
    // store the same value and the audit log shows no phantom change.
    enabledModules: input.enabledModules
      ? WORKSPACE_MODULE_IDS.filter((id) => input.enabledModules!.includes(id))
      : current.enabledModules,
    platformAiKeysAllowed: input.platformAiKeysAllowed ?? current.platformAiKeysAllowed,
  };
  const before = {
    modulesRestricted: current.modulesRestricted,
    enabledModules: current.enabledModules,
    platformAiKeysAllowed: current.platformAiKeysAllowed,
  };
  const changed = JSON.stringify(before) !== JSON.stringify(next);

  // Gitwork's own workspace is where every Gitwork user works, this console included.
  // Restricting its modules or its AI keys by a slip would take features away from the
  // whole team, so it needs saying twice.
  if (changed && current.slug === HOME_WORKSPACE_SLUG && !input.confirmHome) {
    throw new PlatformInputError("This is Gitwork's own workspace. Confirm to change it.");
  }
  // "Chosen modules" with none chosen would lock everyone in the business out of
  // everything but Settings. That is never what was meant.
  if (next.modulesRestricted && next.enabledModules.length === 0) {
    throw new PlatformInputError("Pick at least one module, or give this business every module.");
  }
  return { changed, before, next };
}


// ─── Listing businesses ──────────────────────────────────────────────────────

export const PLATFORM_SORT_KEYS = ["name", "created", "members"] as const;
export type PlatformSortKey = (typeof PLATFORM_SORT_KEYS)[number];
export const PLATFORM_PAGE_SIZE = 20;
export const PLATFORM_MAX_PAGE_SIZE = 50;

export interface PlatformWorkspaceQuery {
  q: string;
  /** 0-based. */
  page: number;
  pageSize: number;
  sort: PlatformSortKey;
  dir: "asc" | "desc";
  /** "every" = unrestricted, "chosen" = a chosen set of modules. */
  modules: "any" | "every" | "chosen";
  /** "gitwork" = may use Gitwork's AI keys, "own" = its own keys only. */
  ai: "any" | "gitwork" | "own";
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T, label: string): T {
  if (value === null || value === "") return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new PlatformInputError(`${label} must be one of: ${allowed.join(", ")}`);
}

function wholeNumber(value: string | null, fallback: number, label: string, min: number, max: number): number {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new PlatformInputError(`${label} must be a whole number`);
  const n = Number(value);
  if (n < min || n > max) throw new PlatformInputError(`${label} must be between ${min} and ${max}`);
  return n;
}

/**
 * Reads and validates the list query (GET /api/platform/workspaces). A bad value is
 * refused with a sentence naming it, never silently replaced by a default.
 */
export function parsePlatformWorkspaceQuery(params: URLSearchParams): PlatformWorkspaceQuery {
  const q = (params.get("q") ?? "").trim();
  if (q.length > 100) throw new PlatformInputError("Search must be 100 characters or fewer");
  const sort = oneOf(params.get("sort"), PLATFORM_SORT_KEYS, "created", "sort");
  return {
    q,
    page: wholeNumber(params.get("page"), 0, "page", 0, 100_000),
    pageSize: wholeNumber(params.get("pageSize"), PLATFORM_PAGE_SIZE, "pageSize", 1, PLATFORM_MAX_PAGE_SIZE),
    sort,
    // Newest first by default; names read A→Z.
    dir: oneOf(params.get("dir"), ["asc", "desc"] as const, sort === "name" ? "asc" : "desc", "dir"),
    modules: oneOf(params.get("modules"), ["any", "every", "chosen"] as const, "any", "modules"),
    ai: oneOf(params.get("ai"), ["any", "gitwork", "own"] as const, "any", "ai"),
  };
}

/** The query back as URL parameters, leaving out defaults so links stay short. */
export function platformQueryString(q: Partial<PlatformWorkspaceQuery>): string {
  const p = new URLSearchParams();
  if (q.q) p.set("q", q.q);
  if (q.page) p.set("page", String(q.page));
  if (q.pageSize && q.pageSize !== PLATFORM_PAGE_SIZE) p.set("pageSize", String(q.pageSize));
  if (q.sort) p.set("sort", q.sort);
  if (q.dir) p.set("dir", q.dir);
  if (q.modules && q.modules !== "any") p.set("modules", q.modules);
  if (q.ai && q.ai !== "any") p.set("ai", q.ai);
  return p.toString();
}

/**
 * Pure version of the server's listing, for the demo and tests: search, filter, sort and
 * page. The server does the same in the database. The page is clamped to the last one,
 * so a filter that shrinks the list never shows an empty page.
 */
export function applyPlatformQuery(all: PlatformWorkspace[], q: PlatformWorkspaceQuery): PlatformWorkspacePage {
  const needle = q.q.toLowerCase();
  const matched = all.filter((w) => {
    if (needle && !w.name.toLowerCase().includes(needle) && !w.slug.toLowerCase().includes(needle)) return false;
    if (q.modules === "every" && w.modulesRestricted) return false;
    if (q.modules === "chosen" && !w.modulesRestricted) return false;
    if (q.ai === "gitwork" && !w.platformAiKeysAllowed) return false;
    if (q.ai === "own" && w.platformAiKeysAllowed) return false;
    return true;
  });
  const sign = q.dir === "asc" ? 1 : -1;
  const collator = new Intl.Collator("en-GB", { sensitivity: "base" });
  matched.sort((a, b) => {
    const c =
      q.sort === "name"
        ? collator.compare(a.name, b.name)
        : q.sort === "members"
          ? a.activeMembers - b.activeMembers
          : Date.parse(a.createdAt) - Date.parse(b.createdAt);
    return c !== 0 ? c * sign : a.id.localeCompare(b.id);
  });
  const pages = Math.max(1, Math.ceil(matched.length / q.pageSize));
  const page = Math.min(q.page, pages - 1);
  return {
    workspaces: matched.slice(page * q.pageSize, (page + 1) * q.pageSize),
    total: matched.length,
    page,
    pageSize: q.pageSize,
  };
}

/** Validates the activity query (GET /api/platform/audit). */
export function parsePlatformAuditQuery(params: URLSearchParams): { page: number; pageSize: number; workspaceId: string | null } {
  const workspaceId = params.get("workspaceId")?.trim() || null;
  if (workspaceId && !/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) throw new PlatformInputError("workspaceId is not a valid id");
  return {
    page: wholeNumber(params.get("page"), 0, "page", 0, 100_000),
    pageSize: wholeNumber(params.get("pageSize"), PLATFORM_PAGE_SIZE, "pageSize", 1, PLATFORM_MAX_PAGE_SIZE),
    workspaceId,
  };
}

/** A new business, as the Platform console sends it (multi-tenant Phase 3). */
export interface NewBusinessInput {
  name: string;
  ownerName?: string | null;
  ownerEmail: string;
}

/** Slugs a business may never take: Gitwork's own, and words that read as Foundry's. */
const RESERVED_SLUGS = new Set([HOME_WORKSPACE_SLUG, "foundry", "admin", "platform", "app", "api", "demo", "www"]);

/** Pure: the slug a business name becomes, before any collision suffix. */
export function businessSlug(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  if (base.length < 2) return "business";
  return RESERVED_SLUGS.has(base) ? `${base}-business` : base;
}

/** Pure: a checked new business, or a PlatformInputError naming what to fix. */
export function planNewBusiness(input: NewBusinessInput): { name: string; slug: string; ownerName: string | null; ownerEmail: string } {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) throw new PlatformInputError("Give the business a name of 2 to 80 characters.");
  const ownerEmail = (input.ownerEmail ?? "").trim().toLowerCase();
  if (!isLooseEmail(ownerEmail)) throw new PlatformInputError("Enter the owner's email address.");
  const ownerName = (input.ownerName ?? "").trim().slice(0, 120) || null;
  return { name, slug: businessSlug(name), ownerName, ownerEmail };
}

// ─── Billing (§272) ──────────────────────────────────────────────────────────

interface CurrentBilling {
  slug: string;
  updatedAt?: string;
  billingStatus: string;
  planId: string | null;
  trialEndsAt: string | null;
}

/** Pure: a date the console sent, as an ISO time, or a PlatformInputError. `YYYY-MM-DD` is the end of that day (UTC). */
export function parseTrialEnd(value: string): string {
  const v = value.trim();
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T23:59:59.999Z`) : Date.parse(v);
  if (!Number.isFinite(t)) throw new PlatformInputError("The trial end isn't a date.");
  return new Date(t).toISOString();
}

/**
 * Pure: what a Platform → Billing save would change. Gitwork's own workspace is refused
 * outright: Gitwork is never billed, and no confirmation box changes that.
 *
 * - complimentary true → COMPLIMENTARY (never billed, never gated).
 * - complimentary false on a complimentary business → TRIALING, ending on the date given
 *   or `defaultTrialDays` from now.
 * - trialEndsAt only applies while it is on a trial. Setting it in the past makes the
 *   business read-only, which is how a lapsed trial is tested (docs/setup/stripe.md §7).
 */
export function planWorkspaceBillingUpdate(
  current: CurrentBilling,
  input: PlatformBillingUpdate,
  ctx: { now: Date; defaultTrialDays: number; planExists: (id: string) => boolean },
) {
  if (input.expectedUpdatedAt && current.updatedAt && Date.parse(input.expectedUpdatedAt) !== Date.parse(current.updatedAt)) {
    throw new PlatformConflictError("Someone else changed this business since you opened it. Reload to see their change.");
  }
  if (current.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork is never billed.");

  const planId = input.planId === undefined ? current.planId : input.planId || null;
  if (planId && planId !== current.planId && !ctx.planExists(planId)) throw new PlatformInputError("That plan doesn't exist, or is archived.");

  let billingStatus = current.billingStatus;
  let trialEndsAt = current.trialEndsAt;
  const askedEnd = input.trialEndsAt === undefined || input.trialEndsAt === null ? input.trialEndsAt : parseTrialEnd(input.trialEndsAt);
  if (input.complimentary === true) {
    billingStatus = "COMPLIMENTARY";
  } else if (input.complimentary === false && current.billingStatus === "COMPLIMENTARY") {
    billingStatus = "TRIALING";
    trialEndsAt = askedEnd ?? new Date(ctx.now.getTime() + ctx.defaultTrialDays * 86_400_000).toISOString();
  } else if (askedEnd !== undefined && askedEnd !== current.trialEndsAt) {
    if (billingStatus !== "TRIALING") throw new PlatformInputError("Only a business on a free trial has a trial end.");
    if (askedEnd === null) throw new PlatformInputError("A trial needs an end date.");
    trialEndsAt = askedEnd;
  }

  const before = { billingStatus: current.billingStatus, planId: current.planId, trialEndsAt: current.trialEndsAt };
  const next = { billingStatus, planId, trialEndsAt };
  return { changed: JSON.stringify(before) !== JSON.stringify(next), before, next };
}

/**
 * Pure: how a business restored from deletion (§420) is billed. Unlike a Billing save, a restore
 * may move ANY status to a trial: a deletion request cancels the Stripe subscription, so the
 * business is usually CANCELED by now, and `planWorkspaceBillingUpdate` refuses a trial end on
 * anything but a trial. Its dead subscription is dropped too (see restoreWorkspace), or the
 * leftover id would block it from ever subscribing again. Throws before anything is written.
 */
export function planRestoreBilling(
  current: { slug: string; trialEndsAt: string | null },
  billing: { mode: "complimentary" } | { mode: "trial"; trialEndsAt: string },
  now: Date,
): { billingStatus: "COMPLIMENTARY" | "TRIALING"; trialEndsAt: string | null } {
  if (current.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork is never billed.");
  if (billing.mode === "complimentary") return { billingStatus: "COMPLIMENTARY", trialEndsAt: current.trialEndsAt };
  const end = parseTrialEnd(billing.trialEndsAt);
  if (Date.parse(end) <= now.getTime()) throw new PlatformInputError("Choose a trial end date in the future.");
  return { billingStatus: "TRIALING", trialEndsAt: end };
}
