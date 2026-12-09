import { describe, expect, it } from "vitest";
import { isUnfurlBot } from "@/lib/unfurl-bots";

describe("isUnfurlBot", () => {
  it("knows the crawlers that preview a pasted link", () => {
    for (const ua of [
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "Slack-ImgProxy (+https://api.slack.com/robots)",
      "facebookexternalhit/1.1 Facebot Twitterbot/1.0",
      "WhatsApp/2.23.20.0",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SkypeUriPreview Preview/0.5",
      "LinkedInBot/1.0",
    ]) {
      expect(isUnfurlBot(ua)).toBe(true);
    }
  });

  it("leaves people's browsers alone", () => {
    expect(isUnfurlBot("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15")).toBe(false);
    expect(isUnfurlBot(null)).toBe(false);
    expect(isUnfurlBot("")).toBe(false);
  });
});
