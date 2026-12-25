import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { modelFor } from "@/server/ai-provider";
import { readSecret } from "@/server/stored-secret";
import { isGitworkWorkspace } from "@/server/workspaces/home";

// ════════════════════════════════════════════════════════════════════════════
// AI spend — reads REAL billed cost from the provider Cost APIs for the Super-Admin
// "AI spend" card. Uses read-only org Admin keys (for Gitwork the env vars take precedence over the
// workspace-stored keys). Never throws to the caller — every failure becomes a
// per-provider status so the card can render gracefully. The whole summary is cached
// in AiResponseCache (~1h) so we don't hit the cost API on every render.
// ════════════════════════════════════════════════════════════════════════════

export type CostProvider = "ANTHROPIC" | "OPENAI";
export type CostStatus = "ok" | "not_configured" | "error";

export interface ProviderCost {
  provider: CostProvider;
  status: CostStatus;
  today: number; // USD
  monthToDate: number; // USD
  currency: string;
  modelLabel: string | null;
  error?: string;
}

export interface AiCostSummary {
  providers: ProviderCost[];
  /** True if at least one provider has an admin key configured. */
  configured: boolean;
  fetchedAt: string;
}

const CACHE_KEY = "ai-cost";
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FETCH_TIMEOUT_MS = 12_000;

interface AdminKeys {
  anthropic: string | null;
  openai: string | null;
}

/**
 * The env Admin keys are Gitwork's own organisation's, so only Gitwork's workspace reads with
 * them (first, as before). Another business uses the key it saved, or reads "not connected":
 * never Gitwork's billing (§270).
 */
async function resolveAdminKeys(ws: {
  id: string;
  anthropicAdminApiKey?: string | null;
  openaiAdminApiKey?: string | null;
}): Promise<AdminKeys> {
  const env = (await isGitworkWorkspace(ws.id))
    ? { anthropic: process.env.ANTHROPIC_ADMIN_KEY?.trim(), openai: process.env.OPENAI_ADMIN_KEY?.trim() }
    : { anthropic: undefined, openai: undefined };
  return {
    anthropic: env.anthropic || readSecret(ws.anthropicAdminApiKey)?.trim() || null,
    openai: env.openai || readSecret(ws.openaiAdminApiKey)?.trim() || null,
  };
}

/** Is the env ANTHROPIC_ADMIN_KEY the one this workspace reads with? Gitwork only. */
export async function anthropicAdminKeyFromServer(workspaceId: string): Promise<boolean> {
  return Boolean(process.env.ANTHROPIC_ADMIN_KEY?.trim()) && (await isGitworkWorkspace(workspaceId));
}

function startOfMonthUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
function startOfDayUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`${res.status} ${res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Anthropic's cost amounts: decimal strings in cents → US dollars. */
export function centsToUsd(v: unknown): number {
  return num(v) / 100;
}

/** Coerce anything number-ish (string or number) to a finite number, else 0. */
function num(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

// ── Anthropic ────────────────────────────────────────────────────────────────
// GET /v1/organizations/cost_report — daily USD buckets. Response shape (defensively
// parsed): { data: [{ starting_at, results: [{ amount, currency }] }] }.
async function anthropicCost(key: string, now: Date, modelLabel: string | null): Promise<ProviderCost> {
  const base: ProviderCost = {
    provider: "ANTHROPIC",
    status: "ok",
    today: 0,
    monthToDate: 0,
    currency: "USD",
    modelLabel,
  };
  try {
    const params = new URLSearchParams({
      starting_at: startOfMonthUtc(now).toISOString(),
      bucket_width: "1d",
    });
    const json = (await fetchJson(
      `https://api.anthropic.com/v1/organizations/cost_report?${params.toString()}`,
      { "x-api-key": key, "anthropic-version": "2023-06-01" },
    )) as { data?: Array<{ starting_at?: string; results?: Array<Record<string, unknown>> }> };

    const dayStart = startOfDayUtc(now).getTime();
    for (const bucket of json.data ?? []) {
      const bucketStart = bucket.starting_at ? Date.parse(bucket.starting_at) : NaN;
      for (const r of bucket.results ?? []) {
        // ⚠️ Anthropic reports cost in CENTS, as a decimal string ("123.45" is $1.2345). This
        // read it as dollars until Nov 2026, so the card would have shown 100× the spend; it
        // never ran, because no Admin key was set.
        const amount = centsToUsd(r.amount);
        if (typeof r.currency === "string") base.currency = r.currency;
        base.monthToDate += amount;
        if (Number.isFinite(bucketStart) && bucketStart >= dayStart) base.today += amount;
      }
    }
    return base;
  } catch (err) {
    return { ...base, status: "error", error: err instanceof Error ? err.message : "fetch failed" };
  }
}

// ── OpenAI ───────────────────────────────────────────────────────────────────
// GET /v1/organizations/costs — daily buckets. { data: [{ start_time, results: [{ amount: { value, currency } }] }] }.
async function openaiCost(key: string, now: Date, modelLabel: string | null): Promise<ProviderCost> {
  const base: ProviderCost = {
    provider: "OPENAI",
    status: "ok",
    today: 0,
    monthToDate: 0,
    currency: "USD",
    modelLabel,
  };
  try {
    const params = new URLSearchParams({
      start_time: String(Math.floor(startOfMonthUtc(now).getTime() / 1000)),
      bucket_width: "1d",
      limit: "62",
    });
    const json = (await fetchJson(
      `https://api.openai.com/v1/organizations/costs?${params.toString()}`,
      { Authorization: `Bearer ${key}` },
    )) as {
      data?: Array<{ start_time?: number; results?: Array<{ amount?: { value?: unknown; currency?: unknown } }> }>;
    };

    const dayStartSec = Math.floor(startOfDayUtc(now).getTime() / 1000);
    for (const bucket of json.data ?? []) {
      for (const r of bucket.results ?? []) {
        const amount = num(r.amount?.value);
        if (typeof r.amount?.currency === "string") base.currency = r.amount.currency;
        base.monthToDate += amount;
        if (typeof bucket.start_time === "number" && bucket.start_time >= dayStartSec) base.today += amount;
      }
    }
    return base;
  } catch (err) {
    return { ...base, status: "error", error: err instanceof Error ? err.message : "fetch failed" };
  }
}

interface CostWorkspace {
  id: string;
  anthropicAdminApiKey?: string | null;
  openaiAdminApiKey?: string | null;
  anthropicModel?: string | null;
  openaiModel?: string | null;
}

/** The model the business chose, or what answers in its place once that has been shut down (§494). */
const modelInUse = (provider: "ANTHROPIC" | "OPENAI", saved: string | null | undefined) => (saved ? modelFor(provider, saved) : null);

async function buildSummary(ws: CostWorkspace): Promise<AiCostSummary> {
  const keys = await resolveAdminKeys(ws);
  const now = new Date();
  const providers: ProviderCost[] = [];

  providers.push(
    keys.anthropic
      ? await anthropicCost(keys.anthropic, now, modelInUse("ANTHROPIC", ws.anthropicModel) ?? "Claude")
      : {
          provider: "ANTHROPIC",
          status: "not_configured",
          today: 0,
          monthToDate: 0,
          currency: "USD",
          modelLabel: modelInUse("ANTHROPIC", ws.anthropicModel) ?? "Claude",
        },
  );

  // Only surface OpenAI when an OpenAI admin key exists (most workspaces are Anthropic-only).
  if (keys.openai) {
    providers.push(await openaiCost(keys.openai, now, modelInUse("OPENAI", ws.openaiModel) ?? "OpenAI"));
  }

  return {
    providers,
    configured: Boolean(keys.anthropic || keys.openai),
    fetchedAt: now.toISOString(),
  };
}

/** A snapshot worth caching: a successful, configured fetch with no provider in error. */
function isCacheable(s: AiCostSummary): boolean {
  return s.configured && !s.providers.some((p) => p.status === "error");
}

/**
 * Cached AI cost summary for the workspace. Returns the cached snapshot when it's < 1h old,
 * otherwise fetches fresh from the provider Cost APIs and re-caches. Stale cache is returned
 * if a refresh fails, so the card always has something to show.
 */
export async function getAiCostSummary(ws: CostWorkspace): Promise<AiCostSummary> {
  const cached = await prisma.aiResponseCache.findUnique({
    where: { workspaceId_cacheKey: { workspaceId: ws.id, cacheKey: CACHE_KEY } },
  });

  if (cached?.response) {
    const snapshot = cached.response as unknown as AiCostSummary;
    const age = Date.now() - new Date(snapshot.fetchedAt).getTime();
    // Only trust a snapshot that represents a successful, configured fetch. A
    // `not_configured` or errored snapshot must NEVER stick — otherwise adding the admin key
    // (or replacing a bad one) wouldn't surface until the 1h TTL expired, which reads to the
    // user as "I added the key but the card still says not set up".
    if (Number.isFinite(age) && age < CACHE_TTL_MS && isCacheable(snapshot)) return snapshot;
  }

  let summary: AiCostSummary;
  try {
    summary = await buildSummary(ws);
  } catch {
    // Total failure — fall back to stale cache or an empty not-configured summary.
    if (cached?.response) return cached.response as unknown as AiCostSummary;
    return { providers: [], configured: false, fetchedAt: new Date().toISOString() };
  }

  // Cache only good snapshots (configured + every provider OK). Not-configured / errored
  // results are returned live but never written, so the card reflects a newly-added or fixed
  // key on the very next load instead of waiting out the TTL.
  if (isCacheable(summary)) {
    await prisma.aiResponseCache.upsert({
      where: { workspaceId_cacheKey: { workspaceId: ws.id, cacheKey: CACHE_KEY } },
      update: { response: summary as unknown as Prisma.InputJsonValue, inputsHash: summary.fetchedAt },
      create: {
        workspaceId: ws.id,
        cacheKey: CACHE_KEY,
        inputsHash: summary.fetchedAt,
        response: summary as unknown as Prisma.InputJsonValue,
      },
    });
  }

  return summary;
}


/**
 * Anthropic's billed spend from `start` up to the last UTC midnight (the cost report stops
 * there; today arrives the next day). Organisation-wide: the same credit pays for every key.
 * Returns null on any failure, so callers fall back to Foundry's own estimate and say so.
 */
export async function anthropicBilledSince(
  key: string,
  start: Date,
  now: Date = new Date(),
): Promise<{ usd: number; through: Date } | null> {
  const through = startOfDayUtc(now);
  if (through.getTime() <= start.getTime()) return { usd: 0, through };
  try {
    let usd = 0;
    let page: string | null = null;
    for (let i = 0; i < 20; i++) {
      const params = new URLSearchParams({
        starting_at: start.toISOString(),
        ending_at: through.toISOString(),
        bucket_width: "1d",
        limit: "31",
      });
      if (page) params.set("page", page);
      const json = (await fetchJson(`https://api.anthropic.com/v1/organizations/cost_report?${params.toString()}`, {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      })) as { data?: Array<{ results?: Array<Record<string, unknown>> }>; has_more?: boolean; next_page?: string | null };
      for (const bucket of json.data ?? []) for (const r of bucket.results ?? []) usd += centsToUsd(r.amount);
      if (!json.has_more || !json.next_page) break;
      page = json.next_page;
    }
    return { usd: Math.round(usd * 10000) / 10000, through };
  } catch {
    return null;
  }
}

/**
 * The Anthropic Admin key Foundry reads billing with: for Gitwork env first, then the
 * workspace's; for another business only its own (§270).
 */
export async function anthropicAdminKey(ws: { id: string; anthropicAdminApiKey?: string | null }): Promise<string | null> {
  return (await resolveAdminKeys(ws)).anthropic;
}
