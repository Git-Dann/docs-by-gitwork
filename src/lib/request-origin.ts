// Foundry's public origin as seen by the client, derived from the incoming
// request's Host header — NOT from `request.url`.
//
// Next.js's self-hosted STANDALONE build (this app's Docker image, §23)
// hardcodes `experimental.trustHostHeader` to the Vercel-platform-detection
// boolean when it writes required-server-files.json
// (next/dist/build/index.js, the "generate-required-server-files" step),
// unconditionally overwriting whatever's set in next.config.ts. The result:
// every Route Handler's `request.url` is built from the server's own bind
// hostname/port (HOSTNAME=0.0.0.0, PORT=3000), never from the real Host
// header — regardless of config, and regardless of what nginx forwards.
// Confirmed by instrumenting Next's own config.js/build/index.js directly;
// this isn't a guess and there's no next.config.ts setting that fixes it.
//
// Any route that needs an absolute URL (OAuth issuer/redirects, resource
// metadata, etc.) must derive it from this helper instead of
// `new URL(request.url).origin` / `.host` / `.protocol`.
//
// ⚠️ Never from X-Forwarded-Host, and not from Host when the canonical origin is known. Both
// are sent by the caller: nginx passes X-Forwarded-Host through untouched, and answers any Host
// on the one server block. Signer links, email links and OAuth issuers built from either could
// point at someone else's domain (a real Foundry email carrying a real signing token). So the
// configured origin (NEXTAUTH_URL / AUTH_URL, set on the VPS) wins, and Host is only the
// fallback where none is configured (local development).
export function originFrom(request: Request): string {
  const configured = canonicalOrigin();
  if (configured) return configured;
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    new URL(request.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** Foundry's configured public origin, or null when none is set. */
function canonicalOrigin(): string | null {
  for (const raw of [process.env.NEXTAUTH_URL, process.env.AUTH_URL]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      // not a URL: try the next one
    }
  }
  return null;
}
