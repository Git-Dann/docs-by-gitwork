/**
 * When a domain's registration runs out, asked of the registry through RDAP. Shared by the uptime
 * monitors (wiki-monitor-expiry.ts) and Pulse. No API key; only the domain name is sent.
 */
import { rdapExpiry } from "@/lib/monitor-expiry";

export interface RegistrationReading {
  expiresAt: Date | null;
  error: string | null;
}

export async function rdapLookup(domain: string, timeoutMs = 10_000): Promise<RegistrationReading> {
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      // rdap.org refuses a request that does not say who is asking (Node's own default gets a 403).
      headers: { accept: "application/rdap+json, application/json", "user-agent": "Gitwork-Pulse/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) return { expiresAt: null, error: "The registry publishes no RDAP record for this domain" };
    if (!res.ok) return { expiresAt: null, error: `RDAP answered HTTP ${res.status}` };
    const expiresAt = rdapExpiry(await res.json());
    return expiresAt ? { expiresAt, error: null } : { expiresAt: null, error: "The registry does not publish an expiry date" };
  } catch (err) {
    return { expiresAt: null, error: err instanceof Error ? err.message : "RDAP lookup failed" };
  }
}
