import { ECOSYSTEMS, type Ecosystem } from "../ecosystem";
import type { CheckGuidance, EcosystemFixes, GuidanceTable } from "./types";
import { APPS_CROSS_PLATFORM_GUIDANCE } from "./apps-cross-platform";
import { APPS_NATIVE_GUIDANCE } from "./apps-native";
import { APPS_PERFORMANCE_GUIDANCE } from "./apps-performance";
import { APPS_SAAS_BUSINESS_GUIDANCE } from "./apps-saas-business";
import { APPS_STORE_GUIDANCE } from "./apps-store";
import { CODE_APPS_GUIDANCE } from "./code-apps";
import { CODE_CI_GUIDANCE } from "./code-ci";
import { CODE_CONTAINERS_GUIDANCE } from "./code-containers";
import { CODE_OBSERVABILITY_GUIDANCE } from "./code-observability";
import { CODE_QUALITY_GUIDANCE } from "./code-quality";
import { CODE_REPO_GUIDANCE } from "./code-repo";
import { CODE_VIBE_GUIDANCE } from "./code-vibe";
import { ANDROID_FIXES } from "./fix-android";
import { DART_FIXES } from "./fix-dart";
import { JS_FIXES } from "./fix-js";
import { PHP_FIXES } from "./fix-php";
import { PYTHON_FIXES } from "./fix-python";
import { SWIFT_FIXES } from "./fix-swift";
import { NEW_2026_GUIDANCE } from "./new-2026";
import { PLATFORM_AI_GUIDANCE } from "./platform-ai";
import { PLATFORM_API_GUIDANCE } from "./platform-api";
import { PLATFORM_AUTH_REPO_GUIDANCE } from "./platform-auth-repo";
import { PLATFORM_AUTH_WEB_GUIDANCE } from "./platform-auth-web";
import { PLATFORM_EMAIL_GUIDANCE } from "./platform-email";
import { PLATFORM_INFRA_GUIDANCE } from "./platform-infra";
import { PLATFORM_PAYMENTS_GUIDANCE } from "./platform-payments";
import { PLATFORM_ROLES_GUIDANCE } from "./platform-roles";
import { REACH_ACCESSIBILITY_GUIDANCE } from "./reach-accessibility";
import { REACH_AI_GUIDANCE } from "./reach-ai";
import { REACH_GLOBAL_GUIDANCE } from "./reach-global";
import { REACH_LEGAL_REPO_GUIDANCE } from "./reach-legal-repo";
import { REACH_LEGAL_GUIDANCE } from "./reach-legal";
import { REACH_MOBILE_GUIDANCE } from "./reach-mobile";
import { REACH_PAGES_GUIDANCE } from "./reach-pages";
import { REACH_SEO_GUIDANCE } from "./reach-seo";
import { REACH_SOCIAL_GUIDANCE } from "./reach-social";
import { REACH_TRUST_GUIDANCE } from "./reach-trust";
import { SECURITY_DESKTOP_GUIDANCE } from "./security-desktop";
import { SECURITY_EXTENSION_GUIDANCE } from "./security-extension";
import { SECURITY_MOBILE_GUIDANCE } from "./security-mobile";
import { SECURITY_REPO_GUIDANCE } from "./security-repo";
import { SECURITY_SERVICE_GUIDANCE } from "./security-service";
import { SECURITY_WEB_GUIDANCE } from "./security-web";

export type { CheckGuidance, GuidanceTable } from "./types";

/**
 * The problem, why it matters and how to fix it, for every check. Server only: the tables are
 * several hundred kilobytes, so the browser gets the few rows a scan needs, attached to its
 * failing checks by `guidanceFor`.
 */
export const GUIDANCE_TABLES: GuidanceTable[] = [
  APPS_CROSS_PLATFORM_GUIDANCE,
  APPS_NATIVE_GUIDANCE,
  APPS_PERFORMANCE_GUIDANCE,
  APPS_SAAS_BUSINESS_GUIDANCE,
  APPS_STORE_GUIDANCE,
  CODE_APPS_GUIDANCE,
  CODE_CI_GUIDANCE,
  CODE_CONTAINERS_GUIDANCE,
  CODE_OBSERVABILITY_GUIDANCE,
  CODE_QUALITY_GUIDANCE,
  CODE_REPO_GUIDANCE,
  CODE_VIBE_GUIDANCE,
  NEW_2026_GUIDANCE,
  PLATFORM_AI_GUIDANCE,
  PLATFORM_API_GUIDANCE,
  PLATFORM_AUTH_REPO_GUIDANCE,
  PLATFORM_AUTH_WEB_GUIDANCE,
  PLATFORM_EMAIL_GUIDANCE,
  PLATFORM_INFRA_GUIDANCE,
  PLATFORM_PAYMENTS_GUIDANCE,
  PLATFORM_ROLES_GUIDANCE,
  REACH_ACCESSIBILITY_GUIDANCE,
  REACH_AI_GUIDANCE,
  REACH_GLOBAL_GUIDANCE,
  REACH_LEGAL_REPO_GUIDANCE,
  REACH_LEGAL_GUIDANCE,
  REACH_MOBILE_GUIDANCE,
  REACH_PAGES_GUIDANCE,
  REACH_SEO_GUIDANCE,
  REACH_SOCIAL_GUIDANCE,
  REACH_TRUST_GUIDANCE,
  SECURITY_DESKTOP_GUIDANCE,
  SECURITY_EXTENSION_GUIDANCE,
  SECURITY_MOBILE_GUIDANCE,
  SECURITY_REPO_GUIDANCE,
  SECURITY_SERVICE_GUIDANCE,
  SECURITY_WEB_GUIDANCE,
];

/** The languages with advice of their own. The rest get the general text, which names no one language's tools. */
export const ECOSYSTEM_FIXES: Partial<Record<Ecosystem, EcosystemFixes>> = {
  js: JS_FIXES,
  python: PYTHON_FIXES,
  php: PHP_FIXES,
  swift: SWIFT_FIXES,
  android: ANDROID_FIXES,
  dart: DART_FIXES,
};

function fixesFor(key: string): Pick<CheckGuidance, "fixFor"> {
  const found = ECOSYSTEMS.flatMap((e) => (ECOSYSTEM_FIXES[e]?.[key] ? [[e, ECOSYSTEM_FIXES[e][key]]] : []));
  return found.length ? { fixFor: Object.fromEntries(found) } : {};
}

export const GUIDANCE: ReadonlyMap<string, CheckGuidance> = new Map(
  GUIDANCE_TABLES.flatMap((t) => Object.entries(t)).map(([key, g]) => [key, { ...g, ...fixesFor(key) }]),
);

/**
 * Guidance for a check that did not pass; null for anything else, so payloads stay small.
 *
 * Pass the scan's language (`ecosystemOf(scan)`), or a Swift project is told how to fix a
 * JavaScript one. Only the chosen fix is returned, never the whole set.
 */
export function guidanceFor(check: { checkKey: string; status: string }, ecosystem: Ecosystem | null): CheckGuidance | null {
  if (check.status !== "FAIL" && check.status !== "WARN") return null;
  const found = GUIDANCE.get(check.checkKey);
  if (!found?.fixFor) return found ?? null;
  const { fixFor, ...general } = found;
  return { ...general, fix: (ecosystem && fixFor?.[ecosystem]) || general.fix };
}

export function withGuidance<C extends { checkKey: string; status: string }>(checks: C[], ecosystem: Ecosystem | null): (C & { guidance: CheckGuidance | null })[] {
  return checks.map((c) => ({ ...c, guidance: guidanceFor(c, ecosystem) }));
}
