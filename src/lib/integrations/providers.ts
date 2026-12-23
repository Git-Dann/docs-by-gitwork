/**
 * Every tool a client's board can be fed from (CLAUDE.md §445). One entry per provider: what it
 * is called, what it asks for, and the words the connect page and the Portal card use. Client-safe
 * and pure: the code that talks to each tool is its adapter (src/server/integrations/adapters/).
 *
 * To add a provider: a value in the schema's IntegrationProvider enum, an entry here, and an
 * adapter. Nothing else names providers one by one.
 */

export type IntegrationProviderId = "JIRA" | "LINEAR" | "GITHUB" | "TRELLO" | "ASANA" | "CLICKUP" | "FEED" | "AI";

/**
 * oauth: approve on the tool's own screen. key: paste a key. feed: paste an address.
 * collect: set up by the team, never through a connect link.
 */
export type ProviderAuth = "oauth" | "key" | "feed" | "collect";

export interface CredentialField {
  name: string;
  label: string;
  placeholder: string;
  /** Shown as dots and never sent back. */
  secret: boolean;
  optional?: boolean;
}

export interface ProviderInfo {
  id: IntegrationProviderId;
  label: string;
  /** One line in the picker. */
  blurb: string;
  auth: ProviderAuth;
  /** What an item is called there ("issue", "card"), and what the client picks ("project"). */
  item: string;
  scope: string;
  /** An address on the tool's own site: what PlatformMark draws the logo from. Null: a generic mark. */
  site: string | null;
  fields: CredentialField[];
  /** Where the client finds the key, step by step. */
  steps: string[];
  helpUrl: string | null;
  /** Changes made in Foundry can go back to it (§447). Its adapter has a `writer`. */
  writes: boolean;
  /** How the client stops it from their side. */
  revoke: string;
}

export const PROVIDERS: readonly ProviderInfo[] = [
  {
    id: "JIRA",
    label: "Jira",
    blurb: "Issues from a Jira Cloud project",
    auth: "oauth",
    item: "issue",
    scope: "project",
    site: "https://id.atlassian.net",
    fields: [],
    steps: [],
    helpUrl: null,
    writes: true,
    revoke: "remove “Foundry by Gitwork” under Connected apps in your Atlassian account settings",
  },
  {
    id: "LINEAR",
    label: "Linear",
    blurb: "Issues from a Linear team",
    auth: "key",
    item: "issue",
    scope: "team",
    site: "https://linear.app",
    fields: [{ name: "apiKey", label: "Personal API key", placeholder: "lin_api_…", secret: true }],
    steps: ["Open Linear's settings, then Security & access.", "Under Personal API keys, make a new key. Read access is enough.", "Copy it here."],
    helpUrl: "https://linear.app/settings/account/security",
    writes: false,
    revoke: "delete the key in Linear's settings, under Security & access",
  },
  {
    id: "GITHUB",
    label: "GitHub Issues",
    blurb: "Issues from a GitHub repository",
    auth: "key",
    item: "issue",
    scope: "repository",
    site: "https://github.com",
    fields: [{ name: "apiKey", label: "Fine-grained access token", placeholder: "github_pat_…", secret: true }],
    steps: [
      "Open GitHub's settings, then Developer settings, then Fine-grained tokens.",
      "Make a token for the one repository, with Issues set to Read-only.",
      "Copy it here.",
    ],
    helpUrl: "https://github.com/settings/personal-access-tokens/new",
    writes: false,
    revoke: "delete the token in GitHub's Developer settings",
  },
  {
    id: "TRELLO",
    label: "Trello",
    blurb: "Cards from a Trello board",
    auth: "key",
    item: "card",
    scope: "board",
    site: "https://trello.com",
    fields: [
      { name: "apiKey", label: "API key", placeholder: "32 letters and numbers", secret: true },
      { name: "apiToken", label: "Token", placeholder: "ATTA…", secret: true },
    ],
    steps: [
      "Open Trello's Power-Up admin page and make a Power-Up (any name).",
      "On its API key page, make a key and copy it here.",
      "Beside the key, open the Token link, allow access, and copy the token here.",
    ],
    helpUrl: "https://trello.com/power-ups/admin",
    writes: false,
    revoke: "revoke the token in your Trello account settings, under Applications",
  },
  {
    id: "ASANA",
    label: "Asana",
    blurb: "Tasks from an Asana project",
    auth: "key",
    item: "task",
    scope: "project",
    site: "https://asana.com",
    fields: [{ name: "apiKey", label: "Personal access token", placeholder: "2/1200…", secret: true }],
    steps: ["Open Asana's developer console.", "Under Personal access tokens, make a new token.", "Copy it here."],
    helpUrl: "https://app.asana.com/0/my-apps",
    writes: false,
    revoke: "delete the token in Asana's developer console",
  },
  {
    id: "CLICKUP",
    label: "ClickUp",
    blurb: "Tasks from a ClickUp list",
    auth: "key",
    item: "task",
    scope: "list",
    site: "https://clickup.com",
    fields: [{ name: "apiKey", label: "API token", placeholder: "pk_…", secret: true }],
    steps: ["Open your ClickUp settings, then Apps.", "Under API Token, choose Generate (or Copy).", "Paste it here."],
    helpUrl: "https://app.clickup.com/settings/apps",
    writes: false,
    revoke: "regenerate the API token in your ClickUp settings, under Apps",
  },
  {
    id: "FEED",
    label: "Data feed",
    blurb: "Any JSON or CSV address: an API, or a published sheet",
    auth: "feed",
    item: "item",
    scope: "feed",
    site: null,
    fields: [
      { name: "url", label: "Address", placeholder: "https://example.com/tasks.json", secret: false },
      { name: "authorization", label: "Authorization header", placeholder: "Bearer …", secret: true, optional: true },
    ],
    steps: [
      "The address should return a list of items as JSON or CSV.",
      "Each item needs a title. An id, status, due date, description and link are used when they're there.",
      "For a Google Sheet, use File, Share, Publish to web, and pick CSV.",
    ],
    helpUrl: null,
    writes: false,
    revoke: "take the address down or change its key",
  },
  {
    id: "AI",
    label: "AI collector",
    blurb: "Reads links or pasted text and brings back the work it finds, for you to check",
    auth: "collect",
    item: "item",
    scope: "source",
    site: null,
    fields: [],
    steps: [],
    helpUrl: null,
    writes: false,
    revoke: "",
  },
];

const BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));

export function providerInfo(id: IntegrationProviderId): ProviderInfo {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`Unknown integration provider: ${id}`);
  return p;
}

export function isProviderId(v: unknown): v is IntegrationProviderId {
  return typeof v === "string" && BY_ID.has(v as IntegrationProviderId);
}

/** Providers a client completes through a connect link. */
export function usesConnectLink(id: IntegrationProviderId): boolean {
  return providerInfo(id).auth !== "collect";
}

/** The AI collector costs money and its output needs a person, so only a person runs it. */
export function runsOnSchedule(id: IntegrationProviderId): boolean {
  return id !== "AI";
}
