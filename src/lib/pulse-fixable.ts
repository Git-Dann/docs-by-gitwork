/**
 * The findings Pulse's fix agent may put in a pull request: config, static files and markup.
 * Shared by the agent and its button, so the button never offers to fix what the agent will
 * refuse (§468).
 */
export const MECHANICALLY_FIXABLE = new Set<string>([
  "csp_header", "hsts_header", "x_frame_options", "referrer_policy", "permissions_policy",
  "content_security_policy_nonce", "csp_frame_ancestors", "csp_report_directive",
  "cross_origin_opener_policy", "cross_origin_resource_policy", "cross_origin_embedder_policy",
  "security_txt", "has_robots_txt", "has_sitemap", "favicon", "pwa_manifest",
  "meta_title", "meta_description", "og_tags", "twitter_card", "canonical_url", "charset_utf8",
  "ccpa_do_not_sell", "accessibility_statement_eaa",
]);

export function fixableCount(checks: { checkKey: string; status: string }[]): number {
  return checks.filter((c) => (c.status === "FAIL" || c.status === "WARN") && MECHANICALLY_FIXABLE.has(c.checkKey)).length;
}
