import { CATEGORIES } from "./categories";
import { type ExtendedCheckContext, type PulseScanCheckInput } from "./_types";
import { claimSeen, claimUnseen, findClaim, proseRuns } from "./page-claims";
import { EU_REPRESENTATIVE_CLAIM } from "./legal-extended";

/** A named mechanism for international data transfers. Acronyms in capitals only. */
export const TRANSFER_MECHANISM_CLAIMS: readonly RegExp[] = [
  /\bSCCs?\b|\bTIAs?\b|\bIDTA\b/,
  /\bstandard contractual clauses\b|\btransfer impact assessments?\b|\bSchrems II\b|\bData Privacy Framework\b|\binternational data transfer agreement\b|\binternational (?:data )?transfers?\b[^.!?]{0,60}\b(?:safeguards?|clauses|adequacy)\b/i,
];

export async function runGlobalDistributionExtended(ctx: ExtendedCheckContext): Promise<PulseScanCheckInput[]> {
  const { hostname } = ctx;
  const html = ctx.pageResult.html;
  const checks: PulseScanCheckInput[] = [];

  // UK PECR
  const hasUkPecr = /pecr|uk.*cookie|ico.*cookie|cookie.*ico|information commissioner.*cookie/i.test(html);
  checks.push({ category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "uk_pecr_cookie_law", label: "UK PECR cookie law compliance", status: hasUkPecr ? "PASS" : "WARN", detail: hasUkPecr ? "UK PECR cookie compliance signals detected." : "No UK PECR reference — UK organisations must comply with the Privacy and Electronic Communications Regulations (PECR) for cookie consent, separate from UK GDPR." });

  // CNIL France
  // The site's own address or declared language. "français" is in every language menu, and
  // "en France" in every shipping page, so either one made a UK or US site French.
  const isFrenchSite = /\.fr$/i.test(hostname) || /<html\b[^>]*[\s:]lang=["']?fr\b/i.test(html);
  const hasCnil = /\bcnil\b|commission nationale de l['’]informatique/i.test(html);
  const cnil = { category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "cnil_france_compliant", label: "CNIL compliance signals (France)" } as const;
  checks.push(!isFrenchSite
    ? { ...cnil, status: "NOT_APPLICABLE", detail: "Not a French site by its address or declared language." }
    : hasCnil
      ? { ...cnil, status: "PASS", detail: "The page names the CNIL, the French data protection authority." }
      // Nothing requires a page to name the regulator, so its absence is not a finding.
      : { ...cnil, status: "INCONCLUSIVE", confidence: "LOW", detail: "This is a French-language or .fr site and the page does not name the CNIL. No rule says it must, so this shows nothing on its own. Check your cookie banner against the CNIL's guidance: refusing has to be as easy as accepting." });

  // EU Art. 27 representative
  // Every non-.eu/.de/.fr host used to be presumed a non-EU organisation targeting the EU.
  // Neither fact is on a web page, so only a named representative is a finding.
  const art27Base = { category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "eu_art27_representative", label: "EU Art. 27 representative named" };
  const art27Quote = findClaim(proseRuns(ctx.contentHtml ?? html), EU_REPRESENTATIVE_CLAIM);
  checks.push(art27Quote
    ? claimSeen(art27Base, "The page names an EU representative under GDPR Art. 27.", art27Quote)
    : claimUnseen(art27Base, "The scanned page does not name an EU representative. Art. 27 applies only to an organisation with no establishment in the EU that offers goods or services to, or monitors, people there; Pulse cannot tell either from a web page. The representative is normally named in the privacy policy, which this check does not read."));

  // Australian Consumer Law
  const hasAuCl = /australian consumer law|consumer guarantees?\b|statutory guarantees?\b|competition and consumer act/i.test(html);
  // Not the word "australia": it is in every country list.
  const isAuSite = /\.au$/i.test(hostname) || /<html\b[^>]*[\s:]lang=["']?en-AU\b/i.test(html);
  const auLaw = { category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "consumer_law_aus", label: "Australian Consumer Law signals" } as const;
  checks.push(!isAuSite
    ? { ...auLaw, status: "NOT_APPLICABLE", detail: "Not an Australian site by its address or declared language." }
    : hasAuCl
      ? { ...auLaw, status: "PASS", detail: "The page refers to Australian consumer guarantees." }
      : { ...auLaw, status: "INCONCLUSIVE", confidence: "LOW", detail: "This is an Australian site and the page does not mention consumer guarantees. That wording normally sits in the terms or returns policy, which this check does not read. Make sure nothing there says customers have no right to a refund: Australian law gives them rights your terms cannot remove." });

  // Local phone numbers
  const hasLocalPhones = /\+44|\+1|\+61|\+49|\+33|\+81|\+86|\(0\)\s*\d{4}|\(800\)|freephone|freecall/i.test(html);
  checks.push({ category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "local_phone_numbers", label: "Local phone numbers for target markets", status: hasLocalPhones ? "PASS" : "WARN", detail: hasLocalPhones ? "Local or international phone numbers detected." : "No local phone numbers detected — providing local numbers in your key markets significantly increases enterprise conversion rates." });

  // EU VAT OSS
  const hasVatOss = /\bVAT\b[^.<]{0,60}\b(?:M?OSS)\b|\b(?:M?OSS)\b[^.<]{0,60}\bVAT\b|\b[Oo]ne[- ][Ss]top[- ][Ss]hop\b[^.<]{0,60}\bVAT\b|\bVAT\b[^.<]{0,60}\b[Oo]ne[- ][Ss]top[- ][Ss]hop\b/.test(html);
  const hasEuSelling = html.includes("€") || /\.eu$/i.test(hostname);
  const vatOss = { category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "vat_moss_oss_signals", label: "EU VAT OSS (One Stop Shop) compliance" } as const;
  checks.push(!(hasEuSelling && ctx.ctx.isPaymentEnabled)
    ? { ...vatOss, status: "NOT_APPLICABLE", detail: "No sign on the page of selling to customers in the EU." }
    : hasVatOss
      ? { ...vatOss, status: "PASS", detail: "The page refers to the EU VAT One Stop Shop." }
      // A tax registration, not something a website has to announce.
      : { ...vatOss, status: "INCONCLUSIVE", confidence: "LOW", detail: "The page shows euro prices. How you account for EU VAT is a tax registration that no website has to mention, so Pulse cannot tell. If you sell to consumers in several EU countries, ask your accountant about the One Stop Shop." });

  // Sub-processor list
  const hasSubProcessors = /sub.processor|data.*processor.*list|vendor.*list|third.*party.*processor|processor.*list/i.test(html);
  checks.push({ category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "gdpr_dpa_list_public", label: "Sub-processors list publicly available", status: hasSubProcessors ? "PASS" : "WARN", detail: hasSubProcessors ? "Sub-processors list signals detected." : "No sub-processors list — GDPR Article 28 requires notifying customers of sub-processors; publishing the list proactively reduces procurement friction." });

  // ISO 27701
  const hasIso27701 = /iso.*27701|27701|privacy.*information.*management|pims.*iso/i.test(html);
  checks.push({ category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "iso_27701_signals", label: "ISO 27701 (privacy management) signals", status: hasIso27701 ? "PASS" : "WARN", detail: hasIso27701 ? "ISO 27701 signals detected." : "No ISO 27701 signals — ISO 27701 (Privacy Information Management) is increasingly requested by enterprise DPOs during vendor assessment." });

  // Transfer impact assessment
  // Word-bounded, in visible copy: "tia" is inside initial, essential and credential, so
  // nearly every page passed. The acronyms are matched in capitals only.
  const transferRuns = proseRuns(ctx.contentHtml ?? html);
  const transferBase = { category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "transfer_impact_assessment", label: "SCCs / Data Transfer Impact Assessment" };
  const transferPhrase = findClaim(transferRuns, TRANSFER_MECHANISM_CLAIMS[0]) ?? findClaim(transferRuns, TRANSFER_MECHANISM_CLAIMS[1]);
  checks.push(transferPhrase
    ? claimSeen(transferBase, "The page names a mechanism for international data transfers. Pulse did not review the agreements themselves.", transferPhrase)
    : claimUnseen(transferBase, "The scanned page does not name a mechanism for international data transfers (such as SCCs or the Data Privacy Framework). That normally sits in the privacy policy or data processing agreement, which Pulse did not read, so this does not show it is missing."));

  // Mentions Légales (France/Belgium)
  const hasMentionsLegales = /mentions.légales|mentions legales|mentions légal/i.test(html) || /href=["'][^"']*legal[^"']*["']/i.test(html);
  checks.push({ category: CATEGORIES.GLOBAL_DISTRIBUTION, checkKey: "local_legal_notice", label: "Mentions Légales (France / Belgium)", status: isFrenchSite ? (hasMentionsLegales ? "PASS" : "WARN") : "PASS", detail: isFrenchSite ? (hasMentionsLegales ? "Mentions Légales page signals detected." : "This is a French site by its address or language, and no legal notice was found — French law (LCEN, article 6) requires a legal notice page naming the publisher, its registration details and the host.") : "Not applicable." });

  return checks;
}
