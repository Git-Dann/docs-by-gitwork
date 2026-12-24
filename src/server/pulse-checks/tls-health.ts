/**
 * Two things about a site's encryption that a browser hides from its owner:
 *
 *  - the server still accepts TLS 1.0 or 1.1, retired in 2021 (RFC 8996);
 *  - the server sends its own certificate without the one that links it to a trusted authority.
 *    Desktop browsers fetch the missing one themselves, so the owner sees a padlock while some
 *    phones, apps, command-line tools and payment webhooks refuse to connect.
 *
 * Verification is never turned off for anything that is sent or trusted. The certificate is READ
 * over an unverified handshake that carries no request (as tls-certificate.ts does). To read the
 * page of a site with an incomplete chain, Pulse does what a browser does: fetches the missing
 * certificate from the address inside the site's own, proves it signed that certificate and leads
 * to an authority this machine already trusts, and then connects with verification ON.
 */
import { X509Certificate } from "node:crypto";
import type { PeerCertificate, TLSSocket, SecureVersion } from "node:tls";
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "./categories";
import { assertPublicHost, fetchScannableUrl, trustIntermediate } from "@/server/pulse-lite/url-guard";

const DEFAULT_PORT = 443;
/** Node refuses the old versions' ciphers and signatures unless asked for them. */
const OLD_CIPHERS = "DEFAULT:@SECLEVEL=0";
export type OldVersion = "TLSv1" | "TLSv1.1";
const OLD: readonly OldVersion[] = ["TLSv1", "TLSv1.1"];
const SAY: Record<OldVersion, string> = { TLSv1: "TLS 1.0", "TLSv1.1": "TLS 1.1" };

export interface TlsTarget { address: string; port?: number; hostname: string; timeoutMs?: number }

type Shake = { ok: true; socket: TLSSocket } | { ok: false; code: string };

async function shake(t: TlsTarget, extra: { version?: SecureVersion; ciphers?: string; ca?: string[]; psk?: Buffer }): Promise<Shake> {
  const tls = await import("node:tls");
  return new Promise((resolve) => {
    let done = false;
    const end = (r: Shake) => { if (!done) { done = true; resolve(r); } };
    try {
      const socket = tls.connect({
        host: t.address, port: t.port ?? DEFAULT_PORT, servername: t.hostname, rejectUnauthorized: false,
        ...(extra.version ? { minVersion: extra.version, maxVersion: extra.version } : {}),
        ...(extra.ciphers ? { ciphers: extra.ciphers } : {}),
        ...(extra.ca ? { ca: extra.ca } : {}),
        ...(extra.psk ? { pskCallback: () => ({ psk: extra.psk!, identity: "pulse" }), checkServerIdentity: () => undefined } : {}),
      }, () => end({ ok: true, socket }));
      socket.setTimeout(t.timeoutMs ?? 5_000, () => { socket.destroy(); end({ ok: false, code: "TIMEOUT" }); });
      socket.on("error", (e) => end({ ok: false, code: (e as NodeJS.ErrnoException).code ?? "ERROR" }));
      socket.on("close", () => end({ ok: false, code: "ECONNRESET" }));
    } catch (e) {
      end({ ok: false, code: (e as NodeJS.ErrnoException).code ?? "ERROR" });
    }
  });
}

// ── Old versions ────────────────────────────────────────────────────────────

/** What a server that has a version turned off does. */
const REFUSAL = /ALERT_PROTOCOL_VERSION|ALERT_HANDSHAKE_FAILURE|ALERT_INSUFFICIENT_SECURITY|HANDSHAKE_FAILURE|UNSUPPORTED_PROTOCOL|WRONG_VERSION_NUMBER|ALERT_INTERNAL_ERROR|^ECONNRESET$/;

let canOffer: Promise<ReadonlySet<OldVersion>> | null = null;

/**
 * Which old versions this machine is able to offer, found out by offering them to a server of our
 * own on the loopback address. Without this, "refused" could mean that our own OpenSSL refused.
 * The server uses a shared key instead of a certificate, so there is no private key to keep.
 */
export function offerableVersions(): Promise<ReadonlySet<OldVersion>> {
  canOffer ??= (async () => {
    const able = new Set<OldVersion>();
    try {
      const tls = await import("node:tls");
      const psk = Buffer.alloc(16, 7);
      const ciphers = "PSK-AES128-CBC-SHA:@SECLEVEL=0";
      const server = tls.createServer({ pskCallback: () => psk, ciphers, minVersion: "TLSv1", maxVersion: "TLSv1.1" }, (s) => { s.on("error", () => undefined); s.end(); });
      server.on("tlsClientError", () => undefined);
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
      const port = (server.address() as { port: number }).port;
      for (const version of OLD) {
        const r = await shake({ address: "127.0.0.1", port, hostname: "localhost", timeoutMs: 2_000 }, { version, ciphers, psk });
        if (r.ok) { able.add(version); r.socket.destroy(); }
      }
      server.close();
    } catch { /* able stays empty: the check then says it could not ask */ }
    return able;
  })();
  return canOffer;
}

export type VersionAnswer = "accepted" | "refused" | "unknown";

export async function askOldVersion(t: TlsTarget, version: OldVersion): Promise<VersionAnswer> {
  let r = await shake(t, { version, ciphers: OLD_CIPHERS });
  // A dropped connection is how many servers say no, and also how a busy one says later.
  if (!r.ok && r.code === "ECONNRESET") r = await shake(t, { version, ciphers: OLD_CIPHERS });
  if (r.ok) {
    const got = r.socket.getProtocol();
    r.socket.destroy();
    return got === version ? "accepted" : "unknown";
  }
  return REFUSAL.test(r.code) ? "refused" : "unknown";
}

// ── The chain ───────────────────────────────────────────────────────────────

export interface ChainReading {
  /** Node's own verdict on what the server sent, against the authorities it trusts. */
  authorized: boolean;
  error: string | null;
  /** Certificates the server sent, its own included. */
  sent: number;
  leaf: X509Certificate;
}

const BROKEN_LINK = /UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT/;
/** Is this error the kind a missing certificate causes? */
export const isBrokenLink = (code: string | null | undefined): boolean => BROKEN_LINK.test(code ?? "");

export async function readChain(t: TlsTarget): Promise<ChainReading | { failed: string }> {
  const r = await shake(t, {});
  if (!r.ok) return { failed: r.code };
  const { socket } = r;
  try {
    const peer = socket.getPeerCertificate(true);
    if (!peer?.raw) return { failed: "no certificate" };
    let sent = 1;
    const seen = new Set([peer.fingerprint256]);
    let next: PeerCertificate = peer.issuerCertificate;
    while (next && !seen.has(next.fingerprint256) && sent < 12) {
      seen.add(next.fingerprint256);
      sent += 1;
      next = (next as typeof peer).issuerCertificate;
    }
    return { authorized: socket.authorized, error: socket.authorizationError ? String((socket.authorizationError as unknown as { code?: string }).code ?? socket.authorizationError) : null, sent, leaf: new X509Certificate(peer.raw) };
  } catch (e) {
    return { failed: e instanceof Error ? e.message.slice(0, 80) : "unreadable certificate" };
  } finally {
    socket.destroy();
  }
}

/** Where a certificate says the one that signed it can be downloaded. */
export function issuerAddresses(cert: X509Certificate): string[] {
  return (cert.infoAccess ?? "").split("\n")
    .flatMap((l) => /^CA Issuers - URI:"?(https?:\/\/[^\s"]{4,300})/i.exec(l)?.[1] ?? [])
    .slice(0, 2);
}

const signed = (issuer: X509Certificate, cert: X509Certificate) => {
  try { return cert.checkIssued(issuer) && cert.verify(issuer.publicKey); } catch { return false; }
};
const inDate = (cert: X509Certificate, now: number) => Date.parse(cert.validFrom) <= now && now <= Date.parse(cert.validTo);

export type FetchCertificate = (url: string) => Promise<Buffer | null>;
const download: FetchCertificate = async (url) => {
  try {
    const res = await fetchScannableUrl(url, { signal: AbortSignal.timeout(4_000), headers: { "User-Agent": "Gitwork-Pulse/1.0" } });
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length > 0 && bytes.length < 64 * 1024 ? bytes : null;
  } catch { return null; }
};

async function authorities(): Promise<string[]> {
  const tls = await import("node:tls");
  return [...tls.getCACertificates("default")];
}

/**
 * The certificates the server left out, or null when that cannot be proved. Each one found must
 * have signed the one before it, and the last must be signed by an authority already trusted here.
 */
export async function missingCertificates(leaf: X509Certificate, opts: { fetch?: FetchCertificate; trusted?: string[]; now?: number } = {}): Promise<X509Certificate[] | null> {
  const get = opts.fetch ?? download;
  const now = opts.now ?? Date.now();
  const roots = (opts.trusted ?? await authorities()).flatMap((pem) => { try { return [new X509Certificate(pem)]; } catch { return []; } });
  const found: X509Certificate[] = [];
  let at = leaf;
  for (let hop = 0; hop < 3; hop++) {
    if (found.length > 0 && roots.some((r) => signed(r, at) && inDate(r, now))) return found;
    let up: X509Certificate | null = null;
    for (const url of issuerAddresses(at)) {
      const bytes = await get(url);
      if (!bytes) continue;
      try {
        const cert = new X509Certificate(bytes);
        if (cert.ca && signed(cert, at) && inDate(cert, now)) { up = cert; break; }
      } catch { /* a bundle or a web page: not something we can use */ }
    }
    if (!up || up.fingerprint256 === at.fingerprint256) return null;
    found.push(up);
    at = up;
  }
  return found.length > 0 && roots.some((r) => signed(r, at) && inDate(r, now)) ? found : null;
}

/**
 * For a site Pulse could not open because its chain is incomplete: prove what is missing and let
 * later requests to this host use it, still verified. False when nothing could be proved.
 */
export async function repairChain(hostname: string): Promise<{ issuer: string } | null> {
  try {
    const address = (await assertPublicHost(hostname)).addresses[0];
    const chain = await readChain({ address, hostname });
    if ("failed" in chain || chain.authorized || !isBrokenLink(chain.error)) return null;
    const missing = await missingCertificates(chain.leaf);
    if (!missing) return null;
    trustIntermediate(hostname, missing.map((c) => c.toString()));
    return { issuer: commonName(missing[0]) };
  } catch { return null; }
}

const commonName = (cert: X509Certificate) => (/^CN=(.{1,80})$/m.exec(cert.subject)?.[1] ?? /^O=(.{1,80})$/m.exec(cert.subject)?.[1] ?? "the issuer's certificate").trim();

// ── The checks ──────────────────────────────────────────────────────────────

export const TLS_HEALTH_CHECKS = [
  ["tls_old_versions_refused", "Retired versions of TLS are switched off"],
  ["tls_certificate_chain", "The server sends its complete certificate chain"],
] as const;
type Verdict = Omit<PulseScanCheckInput, "category" | "checkKey" | "label">;
const check = (n: 0 | 1, v: Verdict): PulseScanCheckInput => ({ category: CATEGORIES.SECURITY, checkKey: TLS_HEALTH_CHECKS[n][0], label: TLS_HEALTH_CHECKS[n][1], ...v });
const unsure = (n: 0 | 1, why: string) => check(n, { status: "INCONCLUSIVE", confidence: "LOW", detail: `Not established: ${why}` });
const SURE = { confidence: "HIGH", evidenceStrength: "VERIFIED" } as const;

export function oldVersionsCheck(hostname: string, answers: Record<OldVersion, VersionAnswer | "not offered">): PulseScanCheckInput {
  const accepted = OLD.filter((v) => answers[v] === "accepted").map((v) => SAY[v]);
  const evidence = OLD.map((v) => `${SAY[v]}: ${answers[v]}`).join(" · ");
  if (accepted.length > 0) {
    return check(0, { ...SURE, status: "WARN", evidence, detail: `${hostname} still accepts ${accepted.join(" and ")}, retired in 2021. Browsers choose a newer version by themselves, so visitors are not affected today, but card-payment and security reviews fail a site for it.` });
  }
  if (OLD.every((v) => answers[v] === "refused")) return check(0, { ...SURE, status: "PASS", evidence, detail: `${hostname} refuses TLS 1.0 and TLS 1.1.` });
  return unsure(0, OLD.every((v) => answers[v] === "not offered")
    ? "the machine Pulse runs on cannot offer the old versions, so it could not ask."
    : `${hostname} gave no clear answer when offered ${OLD.filter((v) => answers[v] !== "refused").map((v) => SAY[v]).join(" and ")}.`);
}

export function chainCheck(hostname: string, chain: ChainReading | { failed: string }, missing: X509Certificate[] | null): PulseScanCheckInput {
  if ("failed" in chain) return unsure(1, `the certificate for ${hostname} could not be read (${chain.failed}).`);
  if (chain.authorized) return check(1, { ...SURE, status: "PASS", detail: `${hostname} sends everything needed to trust its certificate.` });
  if (missing) {
    return check(1, {
      ...SURE, status: "FAIL",
      detail: `${hostname} sends its own certificate but not "${commonName(missing[0])}", the one that links it to a trusted authority. Most browsers find it themselves, so the site looks fine. Some phones, apps, command-line tools and services that call your webhooks do not, and refuse to connect.`,
      evidence: `${chain.error} · sent ${chain.sent} · proved by downloading ${issuerAddresses(chain.leaf)[0] ?? "the issuer's certificate"}`,
    });
  }
  if (isBrokenLink(chain.error)) return unsure(1, `Pulse does not recognise who issued the certificate for ${hostname}, and could not download the issuer's certificate to find out why.`);
  // Expired, self-signed or for another name: a different problem, reported by its own check.
  return check(1, { status: "NOT_APPLICABLE", detail: `The certificate for ${hostname} has a different problem (${chain.error}), so its chain was not judged.` });
}

/** Both checks. One ordinary handshake and two old ones, side by side: well under a second for a healthy site. */
export async function runTlsHealth(hostname: string, at?: { address: string; port: number }, fetchCert?: FetchCertificate, trusted?: string[]): Promise<PulseScanCheckInput[]> {
  let target: TlsTarget;
  try {
    target = { hostname, ...(at ?? { address: (await assertPublicHost(hostname)).addresses[0] }) };
  } catch (e) {
    const why = e instanceof Error ? e.message : "the host could not be resolved.";
    return [unsure(0, why), unsure(1, why)];
  }
  const able = await offerableVersions();
  const ask = (v: OldVersion) => (able.has(v) ? askOldVersion(target, v) : Promise.resolve("not offered" as const));
  const [chain, v10, v11] = await Promise.all([readChain(target), ask("TLSv1"), ask("TLSv1.1")]);
  // Only a server that answers a normal handshake can be said to have refused an old one.
  const answers = "failed" in chain ? { TLSv1: "unknown", "TLSv1.1": "unknown" } as const : { TLSv1: v10, "TLSv1.1": v11 };
  const missing = !("failed" in chain) && !chain.authorized && isBrokenLink(chain.error) ? await missingCertificates(chain.leaf, { fetch: fetchCert, trusted }) : null;
  return [oldVersionsCheck(hostname, answers), chainCheck(hostname, chain, missing)];
}
