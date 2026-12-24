/**
 * SSRF / URL safety guard for the public Pulse lite scanner.
 *
 * Every scanner path is untrusted, including authenticated staff scans,
 * competitors, monitors and browser agents. A saved or redirected target can
 * point at cloud metadata, localhost or a private service. This module is the
 * mandatory gate and pinned transport for all of them.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { getCACertificates } from "node:tls";
import { Agent, fetch as undiciFetch } from "undici";

/** Error carrying an HTTP status so `fromError` maps it to the right response. */
export class UrlNotScannableError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "UrlNotScannableError";
    this.status = status;
  }
}

/** Parse a dotted-quad IPv4 string into its four octets, or null if malformed. */
function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets as [number, number, number, number];
}

/** True for any IPv4 address that must never be reachable from a public scan. */
function isPrivateIpv4(ip: string): boolean {
  const octets = parseIpv4(ip);
  if (!octets) return true; // unparseable → treat as unsafe
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (incl. cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol + TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // deprecated 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false;
}

/** True for any IPv6 address that must never be reachable from a public scan. */
function isPrivateIpv6(ip: string): boolean {
  const addr = ip.toLowerCase().split("%")[0]; // strip zone id
  // Publicly scannable IPv6 is global-unicast 2000::/3. Everything else is
  // loopback, unspecified, mapped/translated, local, multicast, documentation,
  // transition space or reserved. Fail closed on those ranges.
  const first = Number.parseInt(addr.split(":", 1)[0] || "0", 16);
  if (!Number.isFinite(first) || (first & 0xe000) !== 0x2000) return true;
  if (addr.startsWith("2001:db8:")) return true; // documentation
  return false;
}

function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  return true; // not a valid IP → unsafe
}

const BLOCKED_HOST_SUFFIXES = [".local", ".internal", ".localhost", ".lan", ".home.arpa"];
const BLOCKED_HOSTNAMES = new Set(["localhost", "ip6-localhost", "ip6-loopback", "metadata.google.internal"]);

/**
 * Validate that a user-supplied target is safe to fetch from our servers.
 * Normalises the URL (adds https:// if missing), enforces http/https, rejects
 * embedded credentials, and resolves the hostname — rejecting if it (or any of
 * its DNS answers) points at a private/reserved/loopback/link-local address.
 *
 * @returns the normalised URL string + hostname on success.
 * @throws  {UrlNotScannableError} (status 400) on any unsafe input.
 */
export type UrlLookup = (hostname: string) => Promise<{ address: string; family: number }[]>;

/** Looks each host up once. For one short page load, where the browser keeps its own answers anyway. */
export function rememberedLookup(resolve: UrlLookup = systemLookup): UrlLookup {
  const known = new Map<string, ReturnType<UrlLookup>>();
  return (hostname) => {
    const seen = known.get(hostname) ?? resolve(hostname);
    known.set(hostname, seen);
    return seen;
  };
}

const systemLookup: UrlLookup = async (hostname) => lookup(hostname, { all: true });

export async function assertScannableUrl(
  raw: string,
  resolve: UrlLookup = systemLookup,
): Promise<{ url: string; hostname: string; addresses: string[] }> {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) throw new UrlNotScannableError("Enter a URL to scan.");

  // A different scheme (ftp:, file:, javascript:) is refused by name. Prefixing it with
  // https:// turned "file:///etc/passwd" into a host lookup, so the visitor was told the
  // domain could not be resolved — true of nothing they typed.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:/i.test(trimmed) && !/^[^:/]+:\d+(\/|$)/.test(trimmed)) {
    throw new UrlNotScannableError("Only http and https URLs can be scanned.");
  }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new UrlNotScannableError("That doesn't look like a valid URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UrlNotScannableError("Only http and https URLs can be scanned.");
  }
  if (parsed.username || parsed.password) {
    throw new UrlNotScannableError("URLs with embedded credentials are not allowed.");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname) throw new UrlNotScannableError("That doesn't look like a valid URL.");
  if (BLOCKED_HOSTNAMES.has(hostname) || BLOCKED_HOST_SUFFIXES.some((s) => hostname.endsWith(s))) {
    throw new UrlNotScannableError("That host can't be scanned.");
  }

  // If the host is an IP literal, check it directly. Otherwise resolve every
  // answer and reject if any of them is private (basic DNS-rebinding defence).
  let approvedAddresses: string[];
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new UrlNotScannableError("That address can't be scanned.");
    approvedAddresses = [hostname];
  } else {
    let addresses: { address: string }[];
    try {
      addresses = await resolve(hostname);
    } catch {
      throw new UrlNotScannableError("Couldn't resolve that domain — check the URL and try again.");
    }
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
      throw new UrlNotScannableError("That host resolves to a private address and can't be scanned.");
    }
    approvedAddresses = addresses.map((a) => a.address);
  }

  return {
    url: parsed.toString(),
    hostname,
    addresses: approvedAddresses,
  };
}

export interface ScannableRequestDependencies {
  lookup?: UrlLookup;
  request?: (
    url: string,
    init: RequestInit,
    approvedAddresses: readonly string[],
  ) => Promise<Response>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function pinnedRequest(
  url: string,
  init: RequestInit,
  approvedAddresses: readonly string[],
): Promise<Response> {
  const approved = approvedAddresses.map((address) => ({
    address,
    family: isIP(address) as 4 | 6,
  }));
  if (approved.length === 0) throw new UrlNotScannableError("That host has no approved public address.");

  // Pin Undici's connection lookup to the exact addresses approved above. This
  // closes the DNS-rebinding gap between validation and connection while keeping
  // the original hostname for TLS SNI and Host header validation.
  const extra = extraIntermediates(new URL(url).hostname);
  const cacheKey = `${extra ? `${new URL(url).hostname}|` : ""}${approved.map((candidate) => `${candidate.family}:${candidate.address}`).sort().join(",")}`;
  const dispatcher = getPinnedAgent(cacheKey, approved, extra);

  return undiciFetch(url, {
    ...(init as Parameters<typeof undiciFetch>[1]),
    redirect: "manual",
    dispatcher,
  }) as unknown as Promise<Response>;
}

/**
 * Certificates a server should have sent and did not, by host. Verification stays on: these only
 * complete the path to an authority this machine already trusts (Node does not treat an
 * intermediate as one), so a wrong or forged certificate is refused exactly as before.
 * Only `repairChain` (pulse-checks/tls-health.ts) adds to it, after proving the path.
 */
const intermediates = new Map<string, { pems: string[]; until: number }>();
const INTERMEDIATE_TTL_MS = 30 * 60_000;

export function trustIntermediate(hostname: string, pems: string[]): void {
  if (intermediates.size > 200) intermediates.clear();
  intermediates.set(hostname.toLowerCase(), { pems, until: Date.now() + INTERMEDIATE_TTL_MS });
}

function extraIntermediates(hostname: string): string[] | null {
  const held = intermediates.get(hostname.toLowerCase());
  return held && held.until > Date.now() ? held.pems : null;
}

const PINNED_AGENT_TTL_MS = 30_000;
const pinnedAgents = new Map<string, { agent: Agent; expiresAt: number }>();

type ApprovedAddress = { address: string; family: 4 | 6 };

function pinnedLookupResult(
  approved: ReadonlyArray<ApprovedAddress>,
  options: number | { family?: number | "IPv4" | "IPv6"; all?: boolean },
): ApprovedAddress | ApprovedAddress[] {
  const requestedFamily = typeof options === "number" ? options : options?.family;
  const wantedFamily = requestedFamily === "IPv4" ? 4 : requestedFamily === "IPv6" ? 6 : requestedFamily;
  const matching = approved.filter((candidate) => !wantedFamily || candidate.family === wantedFamily);
  const candidates = matching.length > 0 ? matching : [...approved];
  return typeof options === "object" && options?.all ? candidates : candidates[0];
}

/** Test seam for Node's overloaded DNS callback shape. */
export const pinnedLookupResultForTest = pinnedLookupResult;

function getPinnedAgent(cacheKey: string, approved: ReadonlyArray<ApprovedAddress>, extra: string[] | null): Agent {
  const now = Date.now();
  for (const [key, entry] of pinnedAgents) {
    if (entry.expiresAt > now) continue;
    pinnedAgents.delete(key);
    void entry.agent.close();
  }
  const cached = pinnedAgents.get(cacheKey);
  if (cached) return cached.agent;

  const agent = pinnedAgent(approved, extra);
  pinnedAgents.set(cacheKey, { agent, expiresAt: now + PINNED_AGENT_TTL_MS });
  return agent;
}

/** An agent that connects only to the approved addresses. `extra`: see `trustIntermediate`. */
export function pinnedAgent(approved: ReadonlyArray<ApprovedAddress>, extra: string[] | null): Agent {
  return new Agent({
    connect: {
      ...(extra ? { ca: [...getCACertificates("default"), ...extra] } : {}),
      lookup: (_hostname, options, callback) => {
        const result = pinnedLookupResult(approved, options);
        if (Array.isArray(result)) {
          const allCallback = callback as unknown as (
            error: NodeJS.ErrnoException | null,
            addresses: ReadonlyArray<{ address: string; family: 4 | 6 }>,
          ) => void;
          allCallback(null, result);
          return;
        }
        callback(null, result.address, result.family);
      },
    },
  });
}

/**
 * Fetch a user-controlled target without allowing DNS rebinding or unsafe
 * redirects. Every hop is resolved and approved, then the transport is pinned
 * to those exact answers. Redirects are bounded and followed manually.
 */
export async function fetchScannableUrl(
  raw: string,
  init: RequestInit = {},
  dependencies: ScannableRequestDependencies = {},
  options: {
    /**
     * Refuse to follow a redirect that leaves the origin the caller asked for.
     *
     * Off by default, because a scan legitimately follows a target across hosts and carries no
     * credentials while doing it. Callers that send an `Authorization` header MUST turn it on:
     * every hop is issued with the same `init`, so a target that 302s elsewhere would hand that
     * host the caller's bearer token. The SSRF guard does not help there — the attacker's host
     * is perfectly public.
     */
    sameOriginRedirectsOnly?: boolean;
    /**
     * Return the FIRST response, redirect included, instead of following the chain.
     *
     * ⚠️ Without this a caller cannot observe a redirect AT ALL. This function
     * overrides `init.redirect` to `"manual"` unconditionally — it has to, because
     * every hop must be re-approved by the SSRF guard — and then follows the chain
     * itself, so a caller that passed `redirect: "manual"` still received the FINAL
     * response with the redirect invisible.
     *
     * That silently broke `http_redirect`: it probed `http://host` expecting a 301
     * to https, received the followed 200, concluded "no redirect" and WARNed — on
     * every correctly-configured site on the internet. Verified outside Pulse with
     * curl against stripe.com, github.com and gitwork.co.uk: all three answer 301
     * with `Location: https://…`, and all three were reported as not redirecting.
     *
     * Redirect-inspecting callers must set this. The guard still runs on the one hop
     * that is issued, so nothing is loosened.
     */
    followRedirects?: boolean;
  } = {},
): Promise<Response> {
  const resolve = dependencies.lookup ?? systemLookup;
  const request = dependencies.request ?? pinnedRequest;
  let current = raw;
  const startOrigin = (() => {
    try {
      return new URL(raw).origin;
    } catch {
      return null;
    }
  })();

  for (let hop = 0; hop <= 5; hop++) {
    const approved = await assertScannableUrl(current, resolve);
    const response = await request(
      approved.url,
      { ...init, redirect: "manual" },
      approved.addresses,
    );

    if (!REDIRECT_STATUSES.has(response.status)) return boundedResponse(response);
    // Hand the redirect back unfollowed when the caller needs to see it.
    if (options.followRedirects === false) return boundedResponse(response);
    const location = response.headers.get("location");
    if (!location) return boundedResponse(response);
    await response.body?.cancel().catch(() => undefined);
    const next = new URL(location, approved.url).toString();
    if (options.sameOriginRedirectsOnly && startOrigin && new URL(next).origin !== startOrigin) {
      throw new UrlNotScannableError(
        `That endpoint redirected to a different host (${new URL(next).origin}). Refusing to follow it, because the request carries an API token.`,
      );
    }
    current = next;
  }

  throw new UrlNotScannableError("Too many redirects — the target could not be scanned safely.");
}

/** The most of one response body anything fetched through here may read, and for how long. */
export const RESPONSE_BODY_MAX_BYTES = 10 * 1024 * 1024;
export const RESPONSE_BODY_MAX_MS = 30_000;

const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * The response with its body capped in size and time. A caller's own timeout usually ends when
 * the headers arrive, and `response.text()` then waited and buffered for as long as the target
 * kept sending: one public scan of a site that streams forever (or sends gigabytes) could run
 * the shared app container out of memory. Past the cap the body simply ends, so a check reads
 * a truncated page rather than failing.
 */
export function boundedResponse(
  response: Response,
  maxBytes = RESPONSE_BODY_MAX_BYTES,
  maxMs = RESPONSE_BODY_MAX_MS,
): Response {
  if (!response.body || NULL_BODY_STATUSES.has(response.status)) return response;
  const source = response.body.getReader();
  let bytes = 0;
  const stop = () => {
    clearTimeout(deadline);
    void source.cancel().catch(() => undefined);
  };
  const deadline = setTimeout(stop, maxMs);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await source.read();
      } catch {
        clearTimeout(deadline);
        controller.close();
        return;
      }
      if (chunk.done || !chunk.value) {
        clearTimeout(deadline);
        controller.close();
        return;
      }
      const room = maxBytes - bytes;
      if (chunk.value.byteLength >= room) {
        if (room > 0) controller.enqueue(chunk.value.subarray(0, room));
        bytes = maxBytes;
        stop();
        controller.close();
        return;
      }
      bytes += chunk.value.byteLength;
      controller.enqueue(chunk.value);
    },
    cancel() {
      stop();
    },
  });
  let bounded: Response;
  try {
    bounded = new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch {
    stop();
    return response;
  }
  // A Response built here has no url of its own; callers read it to see where a redirect ended.
  Object.defineProperty(bounded, "url", { value: response.url });
  Object.defineProperty(bounded, "redirected", { value: response.redirected });
  return bounded;
}

interface InterceptablePage {
  setRequestInterception(enabled: boolean): Promise<void>;
  on(event: "request", handler: (request: {
    url(): string;
    continue(): Promise<void>;
    abort(): Promise<void>;
  }) => void | Promise<void>): void;
}

/**
 * Apply the same public-target rule to Chromium navigation and subresources.
 * `resolve` lets one page's hundreds of requests share the lookups of its few hosts.
 */
export async function guardBrowserRequests(page: InterceptablePage, resolve: UrlLookup = systemLookup): Promise<void> {
  await page.setRequestInterception(true);
  page.on("request", async (request) => {
    const requestUrl = request.url();
    if (/^(?:data|blob|about):/i.test(requestUrl)) {
      await request.continue().catch(() => undefined);
      return;
    }
    try {
      await assertScannableUrl(requestUrl, resolve);
      await request.continue();
    } catch {
      await request.abort().catch(() => undefined);
    }
  });
}

/**
 * Bare-hostname variant of the SSRF guard — for non-URL probes (e.g. a TCP
 * monitor's host:port). Rejects blocked/loopback/private-resolving hosts.
 * @throws {UrlNotScannableError} (status 400) on any unsafe host.
 */
export async function assertPublicHost(
  hostname: string,
  resolve: UrlLookup = systemLookup,
): Promise<{ hostname: string; addresses: string[] }> {
  const host = (hostname ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!host) throw new UrlNotScannableError("Enter a host.");
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UrlNotScannableError("That host can't be monitored.");
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new UrlNotScannableError("That address can't be monitored.");
    return { hostname: host, addresses: [host] };
  }
  let addresses: { address: string }[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new UrlNotScannableError("Couldn't resolve that host — check it and try again.");
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new UrlNotScannableError("That host resolves to a private address and can't be monitored.");
  }
  return { hostname: host, addresses: addresses.map((candidate) => candidate.address) };
}
