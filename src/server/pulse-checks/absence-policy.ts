// ─────────────────────────────────────────────────────────────────────────────
// ABSENCE POLICY — what an adverse result means when it rests only on not finding something.
//
// A 2026-10 audit verified every finding from 170 real scans against the live sites. Two
// kinds of check kept failing it, and neither was a bug in one probe:
//
//   UNOBSERVABLE — the control lives behind sign-in or on the server (password reset,
//   brute-force protection, MFA, SCIM, billing portal, a DPO contact in the privacy
//   policy). Not finding a sign of it on a public page says nothing about whether it
//   exists, so "No password reset" was a claim about something Pulse never saw (§35).
//   Its adverse result becomes INCONCLUSIVE. A PASS still stands: presence was seen.
//
//   OPTIONAL — the thing is a choice, not a defect (a Product Hunt badge, RTL support,
//   an affiliate programme, Server-Timing, a page naming PECR). Not having it is not a
//   finding, so its adverse result is dropped from the report and the score.
//
// Applied once, in runLiteScan's ingest, so every surface (in-app scan, public scan,
// MCP) agrees. A check whose adverse branch also covers a real observed defect does not
// belong here — fix that check instead.
// ─────────────────────────────────────────────────────────────────────────────

import type { PulseScanCheckInput } from "@/types/pulse";
import type { ScanTarget } from "./check-relevance";
import { SPEED_LAB_EVIDENCE } from "@/server/pulse-speed/words";

/**
 * Adverse only when Pulse looked and did not find it, and the thing can exist without showing
 * where Pulse looked. Each group says WHY it could not be settled: one shared sentence ("decided
 * behind sign-in or on the server") used to be put on all of them, which was untrue of an
 * address in a footer, an ARIA role or a Search Console tag.
 */
const UNOBSERVABLE_GROUPS: ReadonlyArray<{ reason: string; keys: readonly string[] }> = [
  {
    reason: "Not established from outside. This part of the product is behind sign-in, which Pulse does not do, so finding no sign of it on the public pages does not show it is missing.",
    keys: [
      "account_settings", "audit_log_api_export", "billing_portal", "custom_roles",
      "data_deletion_right", "data_export_csv_pdf", "enterprise_sso", "email_verification_flow",
      "guest_anonymous_mode", "in_app_notifications", "invite_expiry", "invite_revocation",
      "invite_workflow", "invoicing_capability", "last_admin_protection", "onboarding_flow",
      "ownership_transfer", "passkey_webauthn_support", "biometric_auth_signals", "magic_link_auth",
      "mfa_admin_enforced", "mfa_signals", "auth_password_reset", "password_reset",
      "auth_security_notifications", "saml_sso_available", "scim_user_provisioning",
      "sso_scim_provisioning", "session_timeout_warning", "timezone_locale_support",
    ],
  },
  {
    reason: "Not established from outside. This runs on the server and leaves nothing on a public page either way, so a website scan cannot tell whether it is in place.",
    keys: [
      "ai_prompt_injection_guardrail", "breach_password_detection", "brute_force_protection",
      "csrf_protection_signals", "graphql_depth_limiting", "ip_allowlisting",
      "load_balancer_detected", "otp_expiry_configured", "token_expiry_short",
    ],
  },
  {
    reason: "Not established from outside. The usual addresses gave no answer Pulse could use, and this often sits at an address or on a host that is not advertised.",
    keys: [
      "api_health_status_endpoint", "health_endpoint",
    ],
  },
  {
    reason: "Not established from outside. The responses Pulse received were not signed-in API calls, and these headers are often sent only on those.",
    keys: [
      "api_rate_limit_headers",
    ],
  },
  {
    reason: "Not established from outside. Monitoring can run on the server, in a bundled file or from a separate service, none of which has to show on the page.",
    keys: [
      "apm_signals", "real_user_monitoring", "uptime_monitoring",
    ],
  },
  {
    reason: "Not established. This is normally written in the privacy policy, terms or another legal page, and this check found no mention on the page it read, so it may still be stated elsewhere.",
    keys: [
      "ccpa_notice_at_collection", "coppa_signals", "data_retention_schedule",
      "gdpr_article13_notice", "gdpr_dpa_list_public", "gdpr_dpo_contact", "gdpr_right_to_object",
      "refund_policy", "payment_refund_policy", "payment_recurring_terms",
      "us_privacy_rights_request", "us_state_optout_signals", "accessibility_statement_eaa",
    ],
  },
  {
    reason: "Not established. Pulse found no postal address on the page it read. It may be on a contact, legal or terms page instead.",
    keys: [
      "physical_address_footer",
    ],
  },
  {
    reason: "Not established. Ownership can also be verified by a DNS record, an uploaded file or a linked Google account, none of which shows in the page, so having no verification tag does not mean the site is unverified.",
    keys: [
      "search_engine_verified", "bing_webmaster_verified",
    ],
  },
  {
    reason: "Not established. This is a listing on another company's site, and the page Pulse read does not link one. The listing may still exist.",
    keys: [
      "g2_capterra_listed", "google_business_profile",
    ],
  },
  {
    reason: "Not established. The markup Pulse read has no landmark elements (<main>, <nav>, <header>, <footer>) and no ARIA landmark roles. They can still be added after the page loads, so check the open page.",
    keys: [
      "aria_roles_valid",
    ],
  },
  {
    reason: "Not established. An error message only appears once someone submits the form with a mistake, and Pulse does not submit forms.",
    keys: [
      "form_error_identification",
    ],
  },
  {
    reason: "Not established. Shortcuts are handled in the site's scripts and need no mention on the page, so none being mentioned does not show there are none.",
    keys: [
      "keyboard_shortcuts_ui",
    ],
  },
  {
    reason: "Not established. How much of the shipped code goes unused can only be measured while the page runs, and the page's markup does not show it.",
    keys: [
      "no_unused_javascript",
    ],
  },
  {
    reason: "Not established. The page Pulse read does not mention or link this. It may be on another page, such as help, documentation or a trust centre.",
    keys: [
      "api_sla_documented", "community_forum_slack", "incident_subscriptions",
      "migration_import_guide", "pci_saq_evidence", "pricing_comparison_table",
      "security_whitepaper", "system_requirements_page",
    ],
  },
  {
    reason: "Not established. Payment methods, tax and checkout normally appear only when someone starts to pay, and Pulse does not start a purchase.",
    keys: [
      "eu_vat", "payment_checkout_provider", "tax_automation", "wallet_payments",
    ],
  },
  {
    reason: "Not established. Tags like this are usually set up inside a tag manager or a script file, which the page's markup does not show.",
    keys: [
      "social_consent_mode", "social_event_tracking",
    ],
  },
  {
    reason: "Not established from the code. Pulse found no sign of this in the repository, but it can be set up or kept outside it, for example with a hosting provider or in another tool.",
    keys: [
      "business_depth_change_approval", "business_depth_continuity_objectives",
      "business_depth_incident_runbook", "business_depth_support_escalation",
      "business_depth_vendor_register", "infra_depth_database_tls",
      "obs_depth_slo_versioned", "pages_depth_incident_history_route",
      "pages_depth_onboarding_guide_route", "pages_depth_security_disclosure_route",
      "payments_depth_dunning_state", "payments_depth_tax_calculation",
      "pulse_secret_history_scope", "pulse_secret_remediation", "svc_express_rate_limit",
    ],
  },
];

const UNOBSERVABLE_REASON: ReadonlyMap<string, string> = new Map(
  UNOBSERVABLE_GROUPS.flatMap(({ reason, keys }) => keys.map((key): [string, string] => [key, reason])),
);

export const UNOBSERVABLE_ABSENCE: ReadonlySet<string> = new Set(UNOBSERVABLE_REASON.keys());

/** Not having it is a choice, not a defect. */
export const OPTIONAL_ABSENCE: ReadonlySet<string> = new Set([
  "aeo_agent_instructions", "aeo_content_feed", "aeo_content_freshness", "aeo_question_answer",
  "aeo_repo_llms_txt", "affiliate_program", "affiliate_programme_page", "amazon_app_store",
  "api_error_rfc7807", "api_sandbox_test_mode", "api_x_versioning", "aria_live_regions",
  "article_schema", "awards_recognition", "breadcrumb_schema", "conference_speaking",
  "cors_policy", "cross_origin_embedder_policy", "cross_origin_resource_policy", "crypto_payments",
  "customer_logo_wall", "email_depth_suppression_before_send", "eprivacy_pecr_compliance",
  "eu_data_residency", "faqpage_schema", "gesture_navigation", "graphql_signal",
  "has_devcontainer", "has_editorconfig", "has_env_example", "has_git_hooks", "has_infra_code",
  "has_makefile", "has_openapi_spec", "high_contrast_css",
  "icp_license", "infra_depth_readiness_liveness", "intellectual_property_notice",
  "investor_backing_listed", "is_monorepo", "iso_27701_signals", "language_switcher",
  "legal_hub_page", "live_chat_signal", "local_business_schema", "local_phone_numbers",
  "mail_x_bounce_handling", "mail_x_reply_to_set", "module_script_type",
  "money_back_signal", "newsletter_signup", "oauth_signals", "offline_mode_capable",
  "og_site_name", "pages_depth_accessibility_route", "pages_depth_data_export_route",
  "pages_depth_privacy_request_route", "pages_depth_supported_platforms_route",
  "pagination_rel_links", "partner_reseller_program", "partners_ecosystem_page",
  "payment_price_currency", "paypal_integration", "perf_depth_async_image_decode",
  "perf_depth_bundle_budget", "perf_depth_long_task_observer", "perf_depth_render_containment",
  "prefers_high_contrast", "press_coverage", "press_media", "product_hunt_badge", "product_schema",
  "public_roadmap", "pulse_supply_chain_inventory", "regional_payment_methods",
  "release_notes_page", "review_schema", "roadmap_public_page", "rtl_support",
  "search_functionality", "sepa_bank_transfer", "server_timing", "service_worker_present",
  "sitemap_index", "smart_app_banner_meta", "social_ad_pixel", "social_aggregate_rating",
  "social_app_store_link", "social_description_distinct", "social_faq_schema",
  "social_media_links", "social_oembed_discovery", "social_og_locale", "social_person_schema",
  "social_profiles_linked", "social_proof_numbers", "social_review_platform",
  "social_share_affordance", "social_short_form_video", "social_speakable_schema",
  "social_tag_manager", "stale_while_revalidate", "store_preview_video", "team_presence",
  "theme_color_defined", "third_party_reviews", "tls_rpt_record", "uk_gdpr_ico_registration",
  "uk_pecr_cookie_law", "video_embed_present", "volume_discount_signals",
]);

const OPTIONAL_DETAIL = "Optional — not having it is not a defect.";

/**
 * Keys whose FAIL is never an absence: Pulse read code that does the opposite of the safeguard
 * (`ssl: { rejectUnauthorized: false }`). "No sign of this was found" would be untrue of it.
 */
const FAIL_IS_SEEN: ReadonlySet<string> = new Set(["infra_depth_database_tls"]);

const isAdverse = (status: PulseScanCheckInput["status"]) => status === "WARN" || status === "FAIL";

/**
 * Unobservable only when the scan is of a WEBSITE. linear.app, posthog.com and figma.com
 * have public APIs, but their specs live on the API or docs host, not at the marketing
 * site's /openapi.json — so not finding one there says nothing. Scanning the API itself,
 * the probe hits the right host and its answer stands.
 */
export const UNOBSERVABLE_ON_WEBSITE: ReadonlySet<string> = new Set([
  "openapi_endpoint", "openapi_spec_served", "graphql_signal",
]);
const ON_WEBSITE_DETAIL =
  "Not established from the website. A public API's spec is usually served from the API or docs host, not the marketing site — scan the API's own URL to check it.";

/** The mirror case: scanning an API host, its docs live on the product's own site. */
export const UNOBSERVABLE_ON_API: ReadonlySet<string> = new Set(["documentation"]);
const ON_API_DETAIL =
  "Not established from the API host. Developer documentation is usually published on the product's own site (stripe.com/docs, not api.stripe.com) — scan that site to check it.";

export function applyAbsencePolicy(
  check: PulseScanCheckInput,
  target?: ScanTarget["kind"],
): PulseScanCheckInput {
  if (!isAdverse(check.status)) return check;
  // Measured in a browser: nothing about it rests on not finding something.
  if (check.evidence?.startsWith(SPEED_LAB_EVIDENCE)) return check;
  if (check.status === "FAIL" && FAIL_IS_SEEN.has(check.checkKey)) return check;
  if (target === "website" && UNOBSERVABLE_ON_WEBSITE.has(check.checkKey)) {
    return { ...check, status: "INCONCLUSIVE", detail: ON_WEBSITE_DETAIL, evidence: check.detail ? `Probe said: ${check.detail}` : check.evidence };
  }
  if (target === "api" && UNOBSERVABLE_ON_API.has(check.checkKey)) {
    return { ...check, status: "INCONCLUSIVE", detail: ON_API_DETAIL, evidence: check.detail ? `Probe said: ${check.detail}` : check.evidence };
  }
  const reason = UNOBSERVABLE_REASON.get(check.checkKey);
  if (reason) {
    return {
      ...check,
      status: "INCONCLUSIVE",
      detail: reason,
      evidence: check.detail ? `Probe said: ${check.detail}` : check.evidence,
    };
  }
  if (OPTIONAL_ABSENCE.has(check.checkKey)) {
    return { ...check, status: "NOT_APPLICABLE", detail: OPTIONAL_DETAIL };
  }
  return check;
}
