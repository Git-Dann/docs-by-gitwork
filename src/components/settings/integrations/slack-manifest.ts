/**
 * Copy-pasteable Slack app manifest. Kept in source so scope changes are PR-reviewable
 * (the canonical file lives at docs/slack-app-manifest.json — keep both in sync).
 * The `_comment` field is dropped because Slack rejects unknown top-level keys.
 */
export const SLACK_APP_MANIFEST_JSON = JSON.stringify(
  {
    display_information: {
      name: "Foundry by Gitwork",
      description: "Foundry's standup, roll-up and client-channel automation for the Gitwork team.",
      background_color: "#1A1A1A",
    },
    features: { bot_user: { display_name: "Foundry", always_online: false } },
    oauth_config: {
      scopes: {
        bot: [
          "chat:write",
          "chat:write.public",
          "chat:write.customize",
          "channels:read",
          "channels:manage",
          "groups:read",
          "groups:write",
          "users:read",
          "users:read.email",
          "team:read",
          "conversations.connect:write",
          "conversations.connect:manage",
          "commands",
        ],
      },
    },
    settings: {
      interactivity: {
        is_enabled: true,
        request_url: "https://foundry.gitwork.co.uk/api/webhooks/slack/interactions",
      },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  },
  null,
  2,
);
