/**
 * Random tokens for connect links and OAuth state, stored only as SHA-256 hashes
 * (CLAUDE.md §192). A leaked database row never yields a working link.
 */

import { createHash, randomBytes } from "node:crypto";

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A token as it appears in a URL: base64url, 43 characters for 32 bytes. */
export function looksLikeToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{40,64}$/.test(token);
}
