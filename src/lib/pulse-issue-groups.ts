/**
 * Which checks are the same problem seen from different places.
 *
 * Pulse runs a check per question it can answer, so one missing tag can fail three of them:
 * the SEO check, the crawl check and the AI-search check all look at the canonical URL. Each
 * row is right, and listing all three reads as three problems. Grouped, they are one issue
 * with one fix; the checks, their keys, their scores and their Settings switches are untouched.
 *
 * Rules for a group:
 * - fixing the first key's problem would normally fix, or be done in the same change as, the rest;
 * - order matters: the first key that is failing names the issue, so put the most specific first;
 * - a key belongs to one group at most (`pulse-issues.test.ts` checks this, and that each exists).
 * Severity is never lost: an issue takes the worst of its checks.
 */
export const ISSUE_GROUPS: Record<string, readonly string[]> = {
  // ── Search and sharing ──
  canonical: ["canonical_url", "canonical_self_referencing", "aeo_canonical", "crawl_canonical_tags"],
  structured_data: ["structured_data", "aeo_structured_data_valid", "organization_schema", "social_org_logo_schema", "social_schema_sameas"],
  client_rendered: ["aeo_content_server_rendered", "spa_client_rendered"],
  page_title: ["vibe_default_title", "meta_title", "crawl_page_titles", "page_title_unique", "social_title_length"],
  page_description: ["meta_description", "crawl_meta_descriptions", "social_description_distinct"],
  share_card: ["og_image", "social_og_image_present", "og_tags", "social_og_title", "social_og_description", "social_og_image_absolute", "social_og_image_size", "social_og_image_ratio", "social_og_image_format", "social_og_image_alt", "twitter_card", "social_twitter_card", "social_twitter_site", "og_site_name", "social_og_type", "social_og_url", "social_og_locale"],
  sitemap: ["has_sitemap", "aeo_sitemap", "crawl_sitemap_urls"],
  broken_links: ["crawl_broken_internal_links", "vibe_broken_links"],
  not_found_page: ["vibe_no_custom_404", "custom_404_page"],
  search_console: ["search_engine_verified", "bing_webmaster_verified"],
  faq_schema: ["faqpage_schema", "social_faq_schema"],
  review_schema: ["review_schema", "social_aggregate_rating"],
  // ── Browser protections ──
  csp: ["csp_header", "content_security_policy_nonce", "csp_report_directive"],
  framing: ["x_frame_options", "csp_frame_ancestors"],
  isolation_headers: ["cross_origin_opener_policy", "cross_origin_resource_policy", "cross_origin_embedder_policy"],
  nosniff: ["x_content_type_options", "api_nosniff_header"],
  session_cookies: ["session_cookie_httponly", "secure_cookie_attributes", "session_cookie_samesite"],
  cors: ["api_cors_credentials", "cors_credentials_restricted", "api_cors_origin_reflection", "web_cors_source_config", "svc_cors_wildcard", "cors_not_wildcard", "cors_policy"],
  server_banner: ["no_server_version", "server_header_leakage", "no_x_powered_by", "api_server_banner"],
  mixed_content: ["no_mixed_content", "crawl_mixed_content"],
  hsts: ["hsts_header", "svc_django_hsts"],
  certificate: ["tls_certificate_chain", "ssl_valid"],
  rate_limiting: ["brute_force_protection", "auth_x_login_rate_limit", "svc_express_rate_limit", "rate_limiting_headers"],
  // ── Exposure ──
  exposed_env: ["no_exposed_env", "no_exposed_env_variants"],
  exposed_git: ["no_exposed_git", "no_exposed_git_config"],
  committed_env: ["repo_env_committed", "vibe_env_not_committed", "web_gitignore_covers_env"],
  leaked_secrets: ["repo_secret_keys", "secrets_in_git_history"],
  secrets_in_logs: ["obs_x_no_secrets_in_logs", "obs_depth_structured_redaction"],
  source_maps: ["no_exposed_source_maps", "builder_sourcemaps_public"],
  graphql_introspection: ["no_graphql_introspection_prod", "api_graphql_introspection"],
  debug_endpoints: ["api_debug_endpoints", "no_debug_endpoints"],
  database_rules: ["supabase_rls_enforced", "web_supabase_rls_migrations"],
  security_contact: ["security_txt", "pages_depth_security_disclosure_route"],
  browser_tests: ["pulse_browser_journeys", "has_e2e_tests", "pulse_browser_failure_evidence", "pulse_browser_release_coverage"],
  vulnerable_dependencies: ["dependency_osv_vulnerabilities", "dependency_audit_clean"],
  // ── Email ──
  spf: ["spf_record", "spf_single_record", "spf_hardfail"],
  dmarc: ["dmarc_record", "dmarc_quarantine_reject", "dmarc_full_coverage", "dmarc_aggregate_reporting"],
  mail_transport: ["mta_sts_policy", "tls_rpt_record", "tls_rpt_destination"],
  // ── Privacy and legal ──
  tracking_consent: ["consent_no_tracking_before_choice", "consent_no_tracking_cookies_before_choice", "cookie_consent", "cookie_consent_granular", "eprivacy_pecr_compliance"],
  us_privacy: ["ccpa_do_not_sell", "ccpa_notice_at_collection", "us_privacy_rights_request", "us_state_optout_signals"],
  privacy_notice: ["gdpr_article13_notice", "gdpr_lawful_basis_stated", "gdpr_right_to_access", "gdpr_right_to_portability", "gdpr_right_to_object", "gdpr_dpo_contact", "privacy_last_updated"],
  accessibility_statement: ["accessibility_statement_eaa", "accessibility_statement", "pages_depth_accessibility_route"],
  ai_disclosure: ["eu_ai_act_disclosure", "ai_ai_act_disclosure"],
  account_deletion: ["data_deletion_right", "pages_depth_account_deletion_route"],
  // ── Accessibility ──
  text_contrast: ["rendered_text_contrast", "sufficient_colour_contrast"],
  focus_visible: ["rendered_focus_visible", "keyboard_focus_visible"],
  skip_link: ["skip_to_main_content", "rendered_skip_link_works"],
  reduced_motion: ["prefers_reduced_motion", "reduced_motion_css"],
  high_contrast: ["prefers_high_contrast", "high_contrast_css"],
  image_alt: ["images_have_alt", "image_alt_coverage", "vibe_empty_alt_images", "crawl_image_alt_text", "social_image_alt_coverage"],
  page_language: ["html_lang", "crawl_html_lang", "language_attribute_body"],
  viewport: ["viewport_meta", "crawl_viewport_meta"],
  // ── Speed ──
  resource_hints: ["preload_hints", "resource_hints_comprehensive", "preconnect_hints", "font_preload_hint", "lcp_fetchpriority_hint"],
  image_delivery: ["lovable_uploads_unoptimised", "responsive_images", "next_gen_image_formats"],
  image_dimensions: ["image_width_height", "image_dimension_attributes"],
  blocking_scripts: ["render_blocking_scripts", "third_party_script_blocking"],
  caching: ["immutable_cache_assets", "caching_headers", "cdn_custom_caching_rules", "stale_while_revalidate"],
  slow_main_content: ["crux_lcp", "psi_lcp"],
  layout_shift: ["crux_cls", "psi_cls"],
  slow_response_to_input: ["crux_inp", "psi_tbt"],
  slow_first_paint: ["crux_fcp", "psi_fcp"],
  overall_speed: ["crux_overall", "psi_performance"],
  // ── Pages and trust ──
  status_page: ["status_page", "public_status_page", "uptime_history_public", "incident_subscriptions"],
  builder_watermark: ["builder_badge_visible", "ai_platform_origin"],
  install_manifest: ["pwa_manifest", "web_app_manifest_linked"],
  social_profiles: ["social_media_links", "social_profiles_linked"],
  community: ["social_community_link", "community_forum_slack"],
  review_sites: ["third_party_reviews", "social_review_platform", "g2_capterra_listed"],
  release_notes: ["changelog", "release_notes_page"],
  public_roadmap: ["roadmap_public_page", "public_roadmap"],
  demo_booking: ["demo_booking", "demo_booking_signal"],
  partner_programme: ["affiliate_program", "affiliate_programme_page", "partners_ecosystem_page", "partner_reseller_program"],
  security_page: ["security_trust_page", "security_dedicated_page", "security_whitepaper"],
  api_docs: ["api_docs_page", "api_docs_signal"],
  // ── The code ──
  dependency_updates: ["has_dependabot", "has_renovate"],
  // No tests at all comes first: CI has nothing to run until there are some.
  automated_tests: ["has_tests", "ci_runs_tests"],
  linting: ["has_linter", "ci_runs_lint"],
  long_functions: ["code_health_long_functions", "code_health_complex_functions"],
  duplicated_code: ["clean_duplication_cross_file", "clean_duplication_in_file"],
  // ── App builds ──
  ios_export_compliance: ["ios_encryption_declaration", "ios_x_encryption_declaration"],
  ios_minimum_version: ["ios_deployment_target", "ios_x_deployment_target"],
  android_shared_storage: ["android_external_storage", "android_x_external_storage"],
  // ── Running it ──
  service_logs: ["svc_structured_logging", "obs_x_log_levels"],
  error_tracking: ["error_monitoring", "svc_error_tracking"],
  health_endpoint: ["health_endpoint", "svc_health_endpoint"],
  lockfile: ["web_dependency_pinning", "svc_dependency_lockfile"],
};

const GROUP_OF = new Map<string, string>();
for (const [id, keys] of Object.entries(ISSUE_GROUPS)) for (const key of keys) GROUP_OF.set(key, id);

/** The issue a check belongs to: its group, or the check itself when it stands alone. */
export function issueIdOf(checkKey: string): string {
  return GROUP_OF.get(checkKey) ?? checkKey;
}

/** Position within the group: the lowest failing one names the issue. */
export function rankInGroup(checkKey: string): number {
  const id = GROUP_OF.get(checkKey);
  return id ? ISSUE_GROUPS[id]!.indexOf(checkKey) : 0;
}
