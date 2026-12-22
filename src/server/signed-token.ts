/**
 * Small signed tokens (§420): a JSON payload and an HMAC of it, keyed by the server's AUTH_SECRET
 * and by what the token is FOR, so a support cookie can never be passed off as an export link.
 * Used for the support-view cookie and the deletion export link. Not encrypted: put nothing
 * secret in a payload, only ids and times.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export type TokenPurpose = "support-view" | "deletion-export";

function secret(): string {
  const s = process.env.AUTH_SECRET?.trim();
  if (!s) throw new Error("AUTH_SECRET is not configured");
  return s;
}

const mac = (purpose: TokenPurpose, body: string) => createHmac("sha256", secret()).update(`${purpose}.${body}`).digest();

export function signToken(purpose: TokenPurpose, payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${mac(purpose, body).toString("base64url")}`;
}

/** The payload, or null for anything malformed, tampered with or signed for another purpose. Never throws. */
export function verifyToken<T extends Record<string, unknown>>(purpose: TokenPurpose, token: string | null | undefined): T | null {
  if (!token || token.length > 2_000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  try {
    const given = Buffer.from(sig, "base64url");
    const expected = mac(purpose, body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : null;
  } catch {
    return null;
  }
}
