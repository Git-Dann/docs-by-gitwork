/**
 * Every tool a client's board can be fed from (CLAUDE.md §445). One entry per provider: what it
 * is called, what it asks for, and the words the connect page and the Portal card use. Client-safe
 * and pure: the code that talks to each tool is its adapter (src/server/integrations/adapters/).
 *
 * To add a provider: a value in the schema's IntegrationProvider enum, an entry here, and an
 * adapter. Nothing else names providers one by one. docs/integrations.md has the recipe.
 */

export type IntegrationProviderId = "JIRA" | "LINEAR" | "GITHUB" | "TRELLO" | "ASANA" | "CLICKUP" | "GITLAB" | "NOTION" | "AIRTABLE" | "MONDAY" | "FEED" | "PUSH" | "AI";

/**
 * oauth: approve on the tool's own screen. key: paste a key. feed: paste an address.
 * collect, push: set up by the team, never through a connect link. What's collected is read when
 * someone asks; what's pushed arrives by itself at an address of ours.
 */
export type ProviderAuth = "oauth" | "key" | "feed" | "collect" | "push";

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
  /** Its statuses are only names (a list, a section, a column), so the team can say where each goes. */
  namedStatuses?: boolean;
  /** Its columns are the client's own, so the team can say which is which. Its adapter has `columns` (§481). */
  ownColumns?: boolean;
  /** Who's on an item can follow both ways, and whether it has room for one or many (§484). Its adapter has `people`. */
  assigns?: "one" | "many";
  /** What the picker calls it, where its own name doesn't say when to choose it. */
  offeredAs?: string;
  /** Its versions, milestones or projects become releases on the client's Plan (§448). */
  releases?: boolean;
  /** Minutes between scheduled syncs, for a tool that counts its calls. Otherwise every run (five). */
  every?: number;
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
    assigns: "one",
    releases: true,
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
    steps: ["Open Linear's settings, then Security & access.", "Under Personal API keys, make a new key that can read, and create and update issues.", "Copy it here."],
    helpUrl: "https://linear.app/settings/account/security",
    writes: true,
    assigns: "one",
    releases: true,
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
      "Make a token for the one repository, with Issues set to Read and write.",
      "Copy it here.",
    ],
    helpUrl: "https://github.com/settings/personal-access-tokens/new",
    writes: true,
    assigns: "many",
    releases: true,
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
    writes: true,
    assigns: "many",
    namedStatuses: true,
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
    writes: true,
    assigns: "one",
    namedStatuses: true,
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
    writes: true,
    assigns: "many",
    namedStatuses: true,
    revoke: "regenerate the API token in your ClickUp settings, under Apps",
  },
  {
    id: "GITLAB",
    label: "GitLab",
    blurb: "Issues from a gitlab.com project",
    auth: "key",
    item: "issue",
    scope: "project",
    site: "https://gitlab.com",
    fields: [{ name: "apiKey", label: "Personal access token", placeholder: "glpat-…", secret: true }],
    steps: ["Open your GitLab settings, then Access tokens.", "Make a token with the api scope.", "Copy it here."],
    helpUrl: "https://gitlab.com/-/user_settings/personal_access_tokens",
    writes: true,
    assigns: "one",
    releases: true,
    revoke: "revoke the token in your GitLab settings, under Access tokens",
  },
  {
    id: "NOTION",
    label: "Notion",
    blurb: "Rows from a Notion database",
    auth: "key",
    item: "row",
    scope: "database",
    site: "https://notion.so",
    fields: [{ name: "apiKey", label: "Integration secret", placeholder: "ntn_…", secret: true }],
    steps: [
      "Open Notion's integrations page and make a new internal integration that can read, update and insert content.",
      "In Notion, open the database, choose ••• then Connections, and add the integration.",
      "Copy the integration's secret here.",
    ],
    helpUrl: "https://www.notion.so/profile/integrations",
    writes: true,
    ownColumns: true,
    namedStatuses: true,
    releases: true,
    revoke: "remove the integration from the database in Notion, or delete it",
  },
  {
    id: "AIRTABLE",
    label: "Airtable",
    blurb: "Records from an Airtable table",
    auth: "key",
    item: "record",
    scope: "table",
    site: "https://airtable.com",
    fields: [{ name: "apiKey", label: "Personal access token", placeholder: "pat…", secret: true }],
    steps: [
      "Open Airtable's token page and make a new token.",
      "Give it data.records:read, data.records:write and schema.bases:read, and add the base it should see.",
      "Copy it here.",
    ],
    helpUrl: "https://airtable.com/create/tokens",
    writes: true,
    ownColumns: true,
    namedStatuses: true,
    releases: true,
    // Free bases stop at 1,000 calls a month, and it can take several to read one table.
    every: 180,
    revoke: "delete the token on Airtable's token page",
  },
  {
    id: "MONDAY",
    label: "monday.com",
    blurb: "Items from a monday.com board",
    auth: "key",
    item: "item",
    scope: "board",
    site: "https://monday.com",
    fields: [{ name: "apiKey", label: "Personal API token", placeholder: "eyJ…", secret: true }],
    steps: ["In monday.com, open your picture, then Developers.", "Open API token and choose Show.", "Copy it here."],
    helpUrl: "https://developer.monday.com/api-reference/docs/authentication",
    writes: true,
    ownColumns: true,
    namedStatuses: true,
    releases: true,
    // The smaller plans stop at 200 calls a day.
    every: 30,
    revoke: "regenerate the API token in monday.com, under Developers",
  },
  {
    id: "PUSH",
    label: "Automation",
    offeredAs: "Anything else",
    blurb: "An address for Zapier, Make, n8n or your own code to send work to",
    auth: "push",
    item: "item",
    scope: "source",
    site: null,
    fields: [],
    steps: [],
    helpUrl: null,
    writes: false,
    namedStatuses: true,
    releases: true,
    revoke: "switch off the automation that sends to it",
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
    ownColumns: true,
    namedStatuses: true,
    releases: true,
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
  return !["collect", "push"].includes(providerInfo(id).auth);
}

/** The AI collector costs money and its output needs a person, so only a person runs it; a push arrives when it's sent. */
export function runsOnSchedule(id: IntegrationProviderId): boolean {
  return usesConnectLink(id);
}

/** Read when somebody presses the button, not kept in step. */
export const isCollector = (id: IntegrationProviderId): boolean => providerInfo(id).auth === "collect";
export const isPush = (id: IntegrationProviderId): boolean => providerInfo(id).auth === "push";

/** The ones made through a connect link, as a list a validator can use. */
export type LinkedProviderId = Exclude<IntegrationProviderId, "AI" | "PUSH">;
export const LINKED_PROVIDERS = PROVIDERS.map((p) => p.id).filter((id): id is LinkedProviderId => usesConnectLink(id)) as [LinkedProviderId, ...LinkedProviderId[]];
