/**
 * Foundry's public pages, in one place (§426): the legal pages, support, and the page about
 * using Foundry in Claude and ChatGPT. The consent screen, the support page, the Slack manifest
 * and the marketplace listings (docs/marketplaces/) all point at these, so a moved page is
 * changed here once.
 *
 * These are Foundry's own pages, the product's, not a business's. Paths are relative; use
 * `foundryPublicUrl` where an absolute address is needed (a manifest, a listing).
 */

import { GITWORK } from "@/lib/gitwork";

export const FOUNDRY_PUBLIC_BASE = "https://foundry.gitwork.co.uk";

export const FOUNDRY_LEGAL_LINKS = {
  privacy: "/foundry/legal/privacy-notice",
  terms: "/foundry/legal/terms-of-service",
  dpa: "/foundry/legal/data-processing-agreement",
  subprocessors: "/foundry/legal/subprocessors",
  cookies: "/foundry/legal/cookie-policy",
  acceptableUse: "/foundry/legal/acceptable-use-policy",
  security: "/foundry/legal/security-overview",
  retention: "/foundry/legal/data-retention-schedule",
  aiTransparency: "/foundry/legal/ai-transparency",
  accessibility: "/foundry/legal/accessibility-statement",
  privacyChoices: "/foundry/legal/privacy-choices",
  privacyRequest: "/foundry/legal/privacy-request",
} as const;

export const FOUNDRY_PAGES = {
  support: "/foundry/support",
  connectors: "/foundry/connectors",
  apiDocs: "/api-docs",
} as const;

/** The MCP endpoint people add to Claude or ChatGPT. */
export const FOUNDRY_MCP_PATH = "/api/mcp";

export function foundryPublicUrl(path: string, base: string = FOUNDRY_PUBLIC_BASE): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

/**
 * Where people write for help. `FOUNDRY_SUPPORT_EMAIL` on the server overrides it (a dedicated
 * support inbox, once there is one); otherwise Gitwork's own address.
 */
export function foundrySupportEmail(env: Record<string, string | undefined> = process.env): string {
  const set = env.FOUNDRY_SUPPORT_EMAIL?.trim();
  return set && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(set) ? set : GITWORK.email;
}
