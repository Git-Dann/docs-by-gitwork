/** What the adapters' `hooks` share (CLAUDE.md §480): checking a call is really from the tool. */

import { createHmac, timingSafeEqual } from "node:crypto";
import { prop, text } from "@/lib/integrations/item";
import { ProviderError } from "@/server/integrations/adapters/types";

/** Two secrets, compared without the time taken giving anything away. */
export function same(given: string | null | undefined, wanted: string | null | undefined): boolean {
  if (!given || !wanted) return false;
  const [a, b] = [Buffer.from(given), Buffer.from(wanted)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/** HMAC-SHA256 of the body in hex, which is how most of them sign. */
export function signed(signature: string | null | undefined, body: string, secret: string | null): boolean {
  return Boolean(secret) && same(signature?.toLowerCase(), createHmac("sha256", secret!).update(body).digest("hex"));
}

/** Jira signs with a JWT made from our app's own client secret. */
export function jiraSigned(authorization: string | null, now = Date.now()): boolean {
  const secret = process.env.ATLASSIAN_CLIENT_SECRET;
  const [head, claims, signature, ...rest] = (/^(?:Bearer|JWT) (\S+)$/i.exec(authorization ?? "")?.[1] ?? "").split(".");
  if (!secret || !head || !claims || !signature || rest.length) return false;
  if (!same(signature, createHmac("sha256", secret).update(`${head}.${claims}`).digest("base64url"))) return false;
  try {
    const read = (part: string): unknown => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    const exp = prop(read(claims), "exp");
    // A minute's grace, for clocks that differ.
    return prop(read(head), "alg") === "HS256" && (typeof exp !== "number" || exp * 1000 > now - 60_000);
  } catch {
    return false;
  }
}

export function hookId(label: string, id: unknown): string {
  const v = text(id, 200);
  if (!v) throw new ProviderError(`${label} didn't say what it made.`);
  return v;
}

/** "acme/web#12": where it was made, and its number there. */
export function splitHookId(id: string): [string, string] {
  const at = id.lastIndexOf("#");
  return [id.slice(0, at), id.slice(at + 1)];
}
