/**
 * A per-token cap on /api/mcp (§426): 120 requests a minute for each access token.
 *
 * A connector that loops (a model retrying a failing tool, a client stuck refreshing) would
 * otherwise hit the database as fast as it can, for every business on the server. 120 a minute
 * is two a second, well above a person working through Claude or ChatGPT, who makes a call
 * every few seconds at most. A batch counts once, as one HTTP request.
 *
 * Keyed on a hash of the token, never the token: the bucket name is stored in `RateLimitHit`.
 * Uses the shared Postgres limiter (src/server/rate-limit.ts), which fails open on a database
 * error, so a hiccup never locks anyone out.
 */

import { createHash } from "node:crypto";
import { assertWithinRateLimit, RateLimitedError } from "@/server/rate-limit";

export const MCP_RATE_LIMIT = { max: 120, windowMs: 60_000 } as const;

export function mcpRateBucket(token: string): string {
  return `mcp:token:${createHash("sha256").update(token).digest("hex").slice(0, 32)}`;
}

/** The bearer token on a request, or null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim() || null;
}

/**
 * Null when the call may go ahead, else the seconds to wait. Only call it once the token has
 * been validated, so an unauthenticated caller can't fill a real token's bucket.
 */
export async function mcpRateLimited(token: string): Promise<number | null> {
  try {
    await assertWithinRateLimit({ bucket: mcpRateBucket(token), ...MCP_RATE_LIMIT });
    return null;
  } catch (err) {
    if (err instanceof RateLimitedError) return err.retryAfterSeconds ?? Math.ceil(MCP_RATE_LIMIT.windowMs / 1000);
    throw err;
  }
}
