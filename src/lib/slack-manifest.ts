/**
 * The Slack app manifests, built from the app's host (§426).
 *
 * Two apps:
 *  - `gitwork`: Gitwork's own app ("Foundry by Gitwork"), set up by pasting a bot token. Nothing
 *    about it changes here; this reproduces docs/slack-app-manifest.json as it was.
 *  - `shared`: the one app every other business installs with Add to Slack (§273), and the one
 *    listed in the Slack Marketplace. docs/slack-app-manifest.multi.json.
 *
 * `npx tsx scripts/slack-manifest.ts [--app shared|gitwork] [--base https://host]` prints one.
 * The two JSON files in docs/ are that script's output for production, and a test fails when
 * they drift (src/lib/__tests__/slack-manifest.test.ts), as do the scopes the install asks for
 * (SLACK_BOT_SCOPES in src/server/slack/oauth.ts).
 *
 * Pure: no server imports, so the Settings page can render the copy block from it.
 */

export const SLACK_MANIFEST_DEFAULT_BASE = "https://foundry.gitwork.co.uk";

export type SlackManifestApp = "gitwork" | "shared";

/** Each bot scope the shared app asks for, and the reason given to Slack's reviewers. */
export const SHARED_APP_SCOPES: ReadonlyArray<{ scope: string; why: string }> = [
  { scope: "app_mentions:read", why: "To answer when someone mentions @Foundry in a channel." },
  { scope: "chat:write", why: "To post daily standups, roll-ups, alerts and Foundry's answers." },
  {
    scope: "chat:write.public",
    why: "To post the daily update to the channel the customer picks in Foundry without first inviting the bot.",
  },
  {
    scope: "chat:write.customize",
    why: "To post as \"Foundry\" with Foundry's icon, so updates are recognisable in busy channels.",
  },
  { scope: "channels:read", why: "To list public channels so the customer can choose where Foundry posts." },
  {
    scope: "channels:history",
    why: "To read the thread a question was asked in, and a client's own internal channel when it is linked to that client in Foundry, so answers follow the conversation.",
  },
  { scope: "channels:manage", why: "To create a channel for a new client, when the customer asks for one in Foundry." },
  { scope: "groups:read", why: "To list private channels the bot has been added to, for the same choice." },
  { scope: "groups:history", why: "As channels:history, for private client channels the bot has been added to." },
  { scope: "groups:write", why: "To create a private internal channel for a new client and invite its team." },
  { scope: "im:history", why: "To read direct messages sent to the Foundry app, so it can answer them." },
  { scope: "im:read", why: "To know which direct message conversations belong to the app." },
  { scope: "im:write", why: "To send a person their own reminders and answers by direct message." },
  { scope: "users:read", why: "To show names in updates and match Slack users to people in Foundry." },
  {
    scope: "users:read.email",
    why: "To match a Slack user to their Foundry account by email, so the assistant answers only with what that person may see.",
  },
  { scope: "team:read", why: "To show which Slack workspace is connected in Foundry's settings." },
  {
    scope: "conversations.connect:write",
    why: "To invite the customer's own client to a shared Slack Connect channel, when the customer asks.",
  },
  { scope: "conversations.connect:manage", why: "To accept and manage that Slack Connect invitation." },
  { scope: "commands", why: "For the /desk slash command." },
];

const GITWORK_SCOPES = [
  "app_mentions:read",
  "chat:write",
  "chat:write.public",
  "chat:write.customize",
  "channels:read",
  "channels:history",
  "channels:manage",
  "groups:read",
  "groups:history",
  "groups:write",
  "im:history",
  "im:read",
  "im:write",
  "users:read",
  "users:read.email",
  "team:read",
  "conversations.connect:write",
  "conversations.connect:manage",
  "commands",
];

export const SHARED_APP_DESCRIPTION =
  "Your Foundry workspace in Slack: daily updates, client channels and an assistant that answers from your own records.";

export const SHARED_APP_LONG_DESCRIPTION =
  "Foundry is a project and delivery workspace for agencies and service businesses. This app connects your Foundry workspace to your Slack workspace.\n\n" +
  "• Daily standups and roll-ups posted as rich cards, with buttons to mark tasks done or add a comment.\n" +
  "• Client channels created for you when a new client is added in Foundry.\n" +
  "• Mention @Foundry in a channel, or send it a direct message, to ask about your clients, projects and tasks. It answers only from your own Foundry workspace, and says plainly when it could not confirm something.\n" +
  "• /desk adds a reminder to your list, or a teammate's.\n\n" +
  "Foundry only reads messages in channels it has been added to, and in direct messages to the app. Nothing from your Slack workspace is shared with any other Foundry customer.";

function cleanBase(base: string): string {
  const url = new URL(base);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("Slack needs an https base URL.");
  }
  return url.origin;
}

export function buildSlackManifest(app: SlackManifestApp, base: string = SLACK_MANIFEST_DEFAULT_BASE) {
  const origin = cleanBase(base);
  if (app === "gitwork") {
    return {
      display_information: {
        name: "Foundry by Gitwork",
        description: "Foundry's standup, roll-up, client-channel and Dispatch automation for the Gitwork team.",
        background_color: "#1A1A1A",
        long_description:
          "Foundry posts the daily standup as rich Block Kit cards (with task drill-down, mark-done, add-comment), publishes the DevOps roll-up, and provisions per-client internal + Slack Connect channels when a new client is onboarded. Mention @Foundry in a channel — or DM it — and Dispatch answers delivery questions (\"where are we with Acme?\", \"what has Priya been working on?\") from Foundry's own records, always stating what it could not confirm. All credentials live in Foundry's Settings → Integrations panel; nothing is stored client-side.",
      },
      features: {
        bot_user: { display_name: "Foundry", always_online: false },
        app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      },
      oauth_config: { scopes: { bot: [...GITWORK_SCOPES] } },
      settings: {
        event_subscriptions: {
          request_url: `${origin}/api/webhooks/slack/events`,
          bot_events: ["app_mention", "message.channels", "message.groups", "message.im"],
        },
        interactivity: { is_enabled: true, request_url: `${origin}/api/webhooks/slack/interactions` },
        org_deploy_enabled: false,
        socket_mode_enabled: false,
        token_rotation_enabled: false,
      },
    };
  }
  return {
    display_information: {
      name: "Foundry",
      description: SHARED_APP_DESCRIPTION,
      background_color: "#1D4ED8",
      long_description: SHARED_APP_LONG_DESCRIPTION,
    },
    features: {
      bot_user: { display_name: "Foundry", always_online: false },
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      slash_commands: [
        {
          command: "/desk",
          url: `${origin}/api/webhooks/slack/commands`,
          description: "Add a reminder to your Foundry desk, or a teammate's",
          usage_hint: "[@teammate] what to do",
          should_escape: false,
        },
      ],
    },
    oauth_config: {
      redirect_urls: [`${origin}/api/integrations/slack/callback`],
      scopes: { bot: SHARED_APP_SCOPES.map((s) => s.scope) },
    },
    settings: {
      event_subscriptions: {
        request_url: `${origin}/api/webhooks/slack/events`,
        bot_events: ["app_mention", "message.channels", "message.groups", "message.im", "app_uninstalled", "tokens_revoked"],
      },
      interactivity: { is_enabled: true, request_url: `${origin}/api/webhooks/slack/interactions` },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

/** The manifest as the JSON files in docs/ hold it (two-space indent, trailing newline). */
export function slackManifestJson(app: SlackManifestApp, base: string = SLACK_MANIFEST_DEFAULT_BASE): string {
  return `${JSON.stringify(buildSlackManifest(app, base), null, 2)}\n`;
}
