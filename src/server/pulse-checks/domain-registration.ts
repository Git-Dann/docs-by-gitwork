/**
 * Is the domain name itself about to lapse? Nobody watches this date, and when it passes the site
 * and the email stop together. Most domains renew themselves days or hours before, so this asks
 * someone to check rather than saying it will happen.
 */
import type { PulseScanCheckInput } from "@/types/pulse";
import { rdapLookup, type RegistrationReading } from "@/server/domain-registration";
import { platformSuffixOf, registrableDomain } from "@/server/pulse-lite/registrable-domain";
import { CATEGORIES } from "./categories";

const DAY_MS = 86_400_000;
/** Shorter than the monitors allow: a scan waits for it. */
const LOOKUP_MS = 5_000;
export const DOMAIN_KEY = "domain_registration_expiry";
export const DOMAIN_LABEL = "The domain name is not about to run out";

export function domainRegistrationVerdict(domain: string, reading: RegistrationReading, now = new Date()): PulseScanCheckInput {
  const base = { category: CATEGORIES.INFRASTRUCTURE, checkKey: DOMAIN_KEY, label: DOMAIN_LABEL } as const;
  if (!reading.expiresAt) {
    return { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: `Not known when ${domain} runs out: ${/publish/.test(reading.error ?? "") ? "its registry does not publish the date" : "the registry did not answer"}. Your registrar shows it.` };
  }
  const left = (reading.expiresAt.getTime() - now.getTime()) / DAY_MS;
  const days = Math.floor(left);
  const date = reading.expiresAt.toISOString().slice(0, 10);
  const sure = { confidence: "HIGH", evidenceStrength: "VERIFIED", evidence: `RDAP: ${domain} expires ${date}` } as const;
  const lost = "If it lapses, the website and every email address on it stop working.";
  if (left < 0) return { ...base, ...sure, status: "FAIL", detail: `The registry says ${domain} ran out on ${date}. It still works because registries allow a short grace period. Renew it today. ${lost}` };
  if (left < 7) return { ...base, ...sure, status: "FAIL", detail: `${domain} runs out ${days === 0 ? "within a day" : `in ${days} day${days === 1 ? "" : "s"}`} (${date}). Check auto-renew is on and that the card it uses still works. ${lost}` };
  if (left < 30) return { ...base, ...sure, status: "WARN", detail: `${domain} runs out in ${days} days (${date}). Check auto-renew is on. ${lost}` };
  return { ...base, ...sure, status: "PASS", detail: `${domain} is registered until ${date}.` };
}

/** Never throws. A name on a shared host (`*.vercel.app`) has no registration of its own. */
export async function domainRegistrationCheck(hostname: string, look: typeof rdapLookup = rdapLookup): Promise<PulseScanCheckInput> {
  const domain = platformSuffixOf(hostname) ? null : registrableDomain(hostname);
  if (!domain) {
    return { category: CATEGORIES.INFRASTRUCTURE, checkKey: DOMAIN_KEY, label: DOMAIN_LABEL, status: "NOT_APPLICABLE", detail: `${hostname} is not a domain of its own that has to be renewed, or Pulse could not tell which part of it is.` };
  }
  return domainRegistrationVerdict(domain, await look(domain, LOOKUP_MS));
}
