import type { MetadataRoute } from "next";
import { LAST_UPDATED, PAGE_URL } from "./production-ready/content";
import { LEGAL_BASE_PATH, LEGAL_DOCUMENTS, LEGAL_LAST_UPDATED, PRIVACY_CHOICES_PATH, legalPath } from "@/lib/legal";

const BASE = "https://foundry.gitwork.co.uk";

/**
 * Sitemap for foundry.gitwork.co.uk.
 *
 * Short by design. This host is the platform, not the marketing site. What is listed is what
 * should be found: /production-ready, Gitwork's production-readiness audit page and the
 * host's one marketing page (§253), /pricing (§422), and the API reference.
 *
 * Every route absent from this list is absent on purpose: session-gated (/app, /deck, /edge),
 * token-gated (/docs, /report, /sign, /onboarding, /timeline, /brand, /wiki, /vet),
 * deliberately unsearchable (/demo), an auth entry point, or noindex (/pulse/features, an
 * internal pitch page). /pulse-overview redirects to /production-ready since §370. A URL must
 * never be both listed here and disallowed in robots.ts; robots-sitemap.test.ts enforces it.
 *
 * The Markdown twin is NOT listed: it is an alternate representation of the page (linked
 * from it with rel="alternate" and sending a canonical Link header back to it), and listing
 * it would invite search engines to treat it as a second page competing with the first.
 *
 * `lastModified` for /production-ready is the day its copy was last reviewed (content.ts),
 * not deploy time: a sitemap that says every page changed on every deploy teaches search
 * engines to ignore the field.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    // NOTE: "/" is deliberately absent. It 307s to /portal/login, which is noindex —
    // listing a redirect in a sitemap is a soft error, and listing a noindex
    // destination contradicts itself.
    {
      url: PAGE_URL,
      lastModified: new Date(`${LAST_UPDATED}T00:00:00Z`),
      changeFrequency: "monthly",
      priority: 1,
    },
    // What Foundry costs (§422). Its lastModified is the day it is read: the plans are live data.
    {
      url: `${BASE}/pricing`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${BASE}/api-docs`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.5,
    },
    // Foundry's own legal pages (§425). Dated by LEGAL_LAST_UPDATED, not deploy time. The
    // privacy request form is left out: it is a form, not something to find by searching.
    ...[LEGAL_BASE_PATH, PRIVACY_CHOICES_PATH, ...LEGAL_DOCUMENTS.map((d) => legalPath(d.slug))].map((path) => ({
      url: `${BASE}${path}`,
      lastModified: new Date(`${LEGAL_LAST_UPDATED}T00:00:00Z`),
      changeFrequency: "yearly" as const,
      priority: 0.3,
    })),
  ];
}
