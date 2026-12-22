import { randomBytes } from "node:crypto";

/**
 * A new invite link's token (§430). The column defaults to `cuid()`, which is sortable and
 * partly predictable (a timestamp and a counter), and the token is the whole credential for
 * /invite/[token]. Every invite is created with 256 random bits instead, URL-safe, without a
 * schema change. Older invites keep their cuid and still work.
 */
export function newInviteToken(): string {
  return randomBytes(32).toString("base64url");
}
