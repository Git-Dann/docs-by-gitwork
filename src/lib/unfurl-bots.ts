/**
 * Link-preview crawlers: what Slack, Teams, WhatsApp, iMessage and the rest send to read a pasted
 * link's title and image. A page that sends a signed-out visitor to a sign-in page must not send
 * one of these there too, or every pasted link previews as "Sign in" (CLAUDE.md §240). Edge-safe:
 * the middleware uses it as well.
 */
const UNFURL_BOT_PATTERN =
  /\b(Slackbot|Slack-ImgProxy|Twitterbot|facebookexternalhit|LinkedInBot|WhatsApp|Discordbot|TelegramBot|SkypeUriPreview|MicrosoftPreview|Mastodon|bsky\.app|Embedly|Iframely)\b/i;

export function isUnfurlBot(userAgent: string | null | undefined): boolean {
  return !!userAgent && UNFURL_BOT_PATTERN.test(userAgent);
}
