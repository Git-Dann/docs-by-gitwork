/**
 * Searching across everything an admin's Dispatch can reach (§244): the matching rule for Slack
 * messages and Drive's query syntax. Pure, so both are tested.
 */

/** Every word of the query appears in the text (any order, any case); short words are skipped. */
export function matchesQuery(text: string, query: string): boolean {
  const t = text.toLowerCase();
  const words = query.toLowerCase().split(/[^a-z0-9£$€%.@'-]+/).filter((w) => w.length > 1);
  return words.length > 0 && words.every((w) => t.includes(w));
}

/** A link to one Slack message: https://slack.com/archives/C123/p1700000000123456. */
export function slackMessageLink(channelId: string, ts: string): string {
  return `https://slack.com/archives/${channelId}/p${ts.replace(".", "")}`;
}

/** Drive's full-text query for some words, with quotes and backslashes escaped. */
export function driveFullTextQuery(query: string): string {
  const safe = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'").trim().slice(0, 200);
  return `fullText contains '${safe}' and trashed = false`;
}

/** "#Client-Wedge-Internal", "client-wedge-internal" or a channel id, as Slack names it. */
export function cleanChannelName(input: string): string {
  return input.trim().replace(/^#/, "").toLowerCase();
}
