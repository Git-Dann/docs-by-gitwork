/**
 * Where the app itself is served (CLAUDE.md §445).
 *
 * ⚠️ Never build a redirect from `req.url` here. Behind the proxy that is the container's own
 * address, so from §193 until §445 every finished Atlassian approval sent the client to
 * https://0.0.0.0:3000/connect/…, and no Jira could be connected. A test pins this.
 */
export function appBase(): string {
  return (process.env.NEXTAUTH_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

/** A page of the connect link on the app's own origin, where the approval's cookie lives. */
export function connectPageUrl(token: string, error?: string): string {
  return `${appBase()}/connect/${encodeURIComponent(token)}${error ? `?error=${encodeURIComponent(error)}` : ""}`;
}

/**
 * Where "Connect" on an OAuth provider's page goes. Always the app's own origin, even when the
 * link was opened on the business's domain: Atlassian returns to the app, and the cookie that ties
 * the approval to this browser has to be set there.
 */
export function approvalStartUrl(token: string): string {
  return `${appBase()}/api/integration-connect/${encodeURIComponent(token)}/start`;
}

/** Where a tool tells us something changed (§480). The key in it is checked, and says whose it is. */
export function hookUrl(key: string): string {
  return `${appBase()}/api/integration-hook/${encodeURIComponent(key)}`;
}

/** Where an automation sends work (§448). The key in it is the whole of its sign-in. */
export function pushUrl(key: string): string {
  return `${appBase()}/api/integration-push/${encodeURIComponent(key)}`;
}
