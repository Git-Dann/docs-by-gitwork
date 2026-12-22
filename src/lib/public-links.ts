/**
 * Public links on a business's own domain (§423).
 *
 * A business that has added and verified a custom hostname in Settings (`docs.acme.com`) gets
 * every link it hands a client built on that host: a shared document, a signing link, a scan
 * report, a timeline, an onboarding form, a connect link. Everyone else, Gitwork included, gets
 * exactly the link they had before, on the app's own origin.
 *
 * Pure and client-safe, so the editor and the server build the same URL. The middleware rewrites
 * a bare `/{token}` on a custom host to `/docs/{token}`, so a document's link there is the short
 * form; every other kind keeps its path, which the app serves on any host.
 */

/** The kinds of public token page. Each maps to its route under the app. */
export const PUBLIC_LINK_PATHS = {
  docs: "/docs",
  sign: "/sign",
  report: "/report",
  timeline: "/timeline",
  onboarding: "/onboarding",
  connect: "/connect",
} as const;

export type PublicLinkKind = keyof typeof PUBLIC_LINK_PATHS;

/** A workspace's hostname fields, as Prisma returns them. */
export interface PublicHostFields {
  customHostname: string | null;
  customHostnameVerified: boolean;
}

/** The hostname a business's links go on: its own, only once verified. Null otherwise. */
export function verifiedPublicHost(fields: PublicHostFields | null | undefined): string | null {
  if (!fields?.customHostnameVerified) return null;
  const host = fields.customHostname?.trim().toLowerCase();
  return host ? host : null;
}

/**
 * The full URL for one public page. `appOrigin` is where the app is served (the browser's origin,
 * or the configured app URL on the server); `host` is the verified custom hostname or null.
 */
export function publicLinkUrl(
  kind: PublicLinkKind,
  token: string,
  { appOrigin, host }: { appOrigin: string; host: string | null },
): string {
  const path = PUBLIC_LINK_PATHS[kind];
  if (host) {
    return kind === "docs" ? `https://${host}/${token}` : `https://${host}${path}/${token}`;
  }
  return `${appOrigin.replace(/\/$/, "")}${path}/${token}`;
}

/** The origin a business's public links start from: its own host, else the app's. */
export function publicOrigin({ appOrigin, host }: { appOrigin: string; host: string | null }): string {
  return host ? `https://${host}` : appOrigin.replace(/\/$/, "");
}
