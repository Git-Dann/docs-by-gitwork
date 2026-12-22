/**
 * Generic Postgres-backed fixed-window rate limiter (no Redis).
 *
 * Counts rows in `RateLimitHit` for a given opaque `bucket` within a time window and
 * throws `RateLimitedError` (HTTP 429 via `fromError`) once the cap is exceeded. Each
 * permitted call records one hit and best-effort prunes the bucket's stale rows.
 *
 * Fail-open by design: any infrastructure error is swallowed so the limiter never blocks
 * a legitimate request because of a transient DB issue. Use it for defence-in-depth on
 * public endpoints, not as a correctness-critical gate.
 */

import { prisma } from "@/lib/prisma";

/** Error carrying a 429 so `fromError` maps it to "Too Many Requests". */
export class RateLimitedError extends Error {
  status = 429;
  constructor(
    message = "Too many requests — please slow down and try again shortly.",
    /** Seconds until the window has room again, for a `Retry-After` header. */
    public readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "RateLimitedError";
  }
}

/** Seconds until the oldest hit in the window ages out: when the next call would be let in. */
async function secondsUntilRoom(bucket: string, since: Date, windowMs: number): Promise<number> {
  const fallback = Math.ceil(windowMs / 1000);
  try {
    const oldest = await prisma.rateLimitHit.findFirst({
      where: { bucket, createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    if (!oldest) return fallback;
    return Math.min(fallback, Math.max(1, Math.ceil((oldest.createdAt.getTime() + windowMs - Date.now()) / 1000)));
  } catch {
    return fallback;
  }
}

export async function assertWithinRateLimit(params: {
  bucket: string;
  max: number;
  windowMs: number;
  message?: string;
}): Promise<void> {
  try {
    const since = new Date(Date.now() - params.windowMs);
    const recent = await prisma.rateLimitHit.count({
      where: { bucket: params.bucket, createdAt: { gte: since } },
    });
    if (recent >= params.max) {
      throw new RateLimitedError(params.message, await secondsUntilRoom(params.bucket, since, params.windowMs));
    }
    await prisma.rateLimitHit.create({ data: { bucket: params.bucket } });
    // Best-effort prune of this bucket's rows that have aged out of the window.
    void prisma.rateLimitHit
      .deleteMany({ where: { bucket: params.bucket, createdAt: { lt: since } } })
      .catch(() => {});
  } catch (error) {
    if (error instanceof RateLimitedError) throw error;
    // Fail-open on any infra error — never block a legitimate request.
  }
}

/**
 * The client's IP, for rate-limit buckets. Trusts only what our own proxy wrote:
 *
 * - `X-Real-IP` first. nginx sets it to `$remote_addr` on every request
 *   (deploy/nginx/foundry.conf), overwriting anything the client sent; Vercel sets it too.
 * - Otherwise the RIGHTMOST `X-Forwarded-For` hop. nginx appends the connecting address to
 *   whatever the client sent (`$proxy_add_x_forwarded_for`), so the first entry is the client's
 *   own claim. Keying on it let a script pick a fresh bucket per request.
 */
export function clientIpFrom(headers: Headers): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const hops = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  return hops.at(-1) ?? null;
}
