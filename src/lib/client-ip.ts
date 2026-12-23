/**
 * The client's IP, for rate-limit buckets and for evidence (signatures, document views).
 * Pure: shared by src/server/rate-limit.ts and src/server/visitor-context.ts (§430). Trusts only what our own proxy wrote:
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
