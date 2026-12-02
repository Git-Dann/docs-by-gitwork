/**
 * Atlassian OAuth 2.0 (3LO) for the "Foundry by Gitwork" app (docs/jira-sync-plan.md §3.2,
 * CLAUDE.md §192). The app is registered in Atlassian's developer console with resource-level
 * access and the four classic Jira scopes below; ATLASSIAN_CLIENT_ID / ATLASSIAN_CLIENT_SECRET
 * reach the VPS through the deploy's managed secrets.
 *
 * ⚠️ Refresh tokens ROTATE: every refresh returns a new one and the old one stops working, so the
 * caller must save what `refreshAccessToken` returns before using the access token.
 */

export const JIRA_SCOPES = ["read:jira-work", "write:jira-work", "read:jira-user", "manage:jira-webhook"] as const;

const AUTH_URL = "https://auth.atlassian.com/authorize";
const TOKEN_URL = "https://auth.atlassian.com/oauth/token";
const RESOURCES_URL = "https://api.atlassian.com/oauth/token/accessible-resources";

export class JiraAuthError extends Error {
  constructor(
    message: string,
    /** True when the grant is gone (revoked, expired refresh token): someone must connect again. */
    public readonly needsReconnect: boolean,
  ) {
    super(message);
  }
}

export interface JiraTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
}

export interface JiraSite {
  id: string;
  url: string;
  name: string;
}

export function jiraOAuthConfigured(): boolean {
  return Boolean(process.env.ATLASSIAN_CLIENT_ID && process.env.ATLASSIAN_CLIENT_SECRET);
}

function appBase(): string {
  return (process.env.NEXTAUTH_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

/** Must match the callback URL registered on the Atlassian app exactly. */
export function jiraRedirectUri(): string {
  return `${appBase()}/api/integrations/jira/callback`;
}

function credentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.ATLASSIAN_CLIENT_ID;
  const clientSecret = process.env.ATLASSIAN_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new JiraAuthError("The Atlassian app isn't configured on this server (ATLASSIAN_CLIENT_ID / SECRET).", false);
  return { clientId, clientSecret };
}

export function jiraAuthorizeUrl(state: string): string {
  const { clientId } = credentials();
  const params = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: clientId,
    // offline_access is what returns a refresh token, so a client never has to reconnect hourly.
    scope: [...JIRA_SCOPES, "offline_access"].join(" "),
    redirect_uri: jiraRedirectUri(),
    state,
    response_type: "code",
    prompt: "consent",
  });
  return `${AUTH_URL}?${params.toString()}`;
}

type FetchLike = typeof fetch;

async function tokenRequest(body: Record<string, string>, fetchImpl: FetchLike): Promise<JiraTokens> {
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== "string") {
    const error = typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
    // invalid_grant / unauthorized_client: the grant itself is gone, not a passing fault.
    const gone = res.status === 400 || res.status === 401 || res.status === 403;
    throw new JiraAuthError(`Atlassian refused the token request (${error}).`, gone);
  }
  if (typeof data.refresh_token !== "string") {
    throw new JiraAuthError("Atlassian returned no refresh token, so the connection couldn't stay signed in.", true);
  }
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    // A minute early, so a token never expires mid-request.
    expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000,
  };
}

export function exchangeJiraCode(code: string, fetchImpl: FetchLike = fetch): Promise<JiraTokens> {
  const { clientId, clientSecret } = credentials();
  return tokenRequest(
    { grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret, code, redirect_uri: jiraRedirectUri() },
    fetchImpl,
  );
}

export function refreshJiraTokens(refreshToken: string, fetchImpl: FetchLike = fetch): Promise<JiraTokens> {
  const { clientId, clientSecret } = credentials();
  return tokenRequest({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }, fetchImpl);
}

/** The Jira sites this grant reaches (resource-level access: normally exactly one). */
export async function jiraAccessibleSites(accessToken: string, fetchImpl: FetchLike = fetch): Promise<JiraSite[]> {
  const res = await fetchImpl(RESOURCES_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new JiraAuthError(`Couldn't list the Jira sites (HTTP ${res.status}).`, res.status === 401);
  const data = (await res.json().catch(() => [])) as unknown;
  if (!Array.isArray(data)) return [];
  const out: JiraSite[] = [];
  for (const r of data) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const scopes = Array.isArray(o.scopes) ? o.scopes : [];
    // Only Jira sites (a Confluence-only resource would also be listed).
    if (!scopes.some((s) => typeof s === "string" && s.includes("jira"))) continue;
    if (typeof o.id === "string" && typeof o.url === "string" && /^https:\/\//.test(o.url)) {
      out.push({ id: o.id, url: o.url.replace(/\/+$/, ""), name: typeof o.name === "string" ? o.name.slice(0, 200) : o.url });
    }
  }
  return out;
}
