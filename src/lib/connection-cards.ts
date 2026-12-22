/**
 * Settings → Connections (CLAUDE.md §424): one card per service a business connects itself, each
 * with its status in plain words and one primary action. Pure, so the page, the welcome flow and
 * the tests agree on what a card says.
 *
 * The rule for a service this server can't offer (its platform app isn't configured): the card
 * says "Not available yet" and has no button, rather than a button that fails at the provider.
 */

import { brokenOnLabel } from "@/lib/connection-health";

export interface ConnectionsServices {
  isGitwork: boolean;
  canManage: boolean;
  slack: { configured: boolean; connected: boolean; viaFoundryApp: boolean; teamName: string | null; needsReconnect: boolean; lastError: string | null };
  google: { configured: boolean; restrictedApproved: boolean; connected: boolean; email: string | null; tier: 1 | 2 | null };
  github: { connected: boolean; login: string | null; detail: string | null; needsReconnect: boolean; lastError: string | null };
}

export interface ConnectionsExtras {
  slack: { channelCount: number; brokenAt: string | null; brokenReason: string | null };
  github: { brokenAt: string | null; brokenReason: string | null };
  google: { peopleConnected: number; people: number };
  email: { mode: "own" | "foundry" | "none"; provider: string | null; fromAddress: string | null };
  ai: { mode: "own" | "foundry" | "none"; provider: string; platformAllowed: boolean };
  jira: { configured: boolean; connected: number; needsReconnect: number };
}

export type ConnectionCardId = "slack" | "google" | "email" | "github" | "jira" | "ai";
export type ConnectionCardState = "connected" | "not_connected" | "needs_reconnect" | "unavailable";
/**
 * What the one button does. `connect`, `reconnect` and `replace` start the service's own connect
 * step; `disconnect` asks first; `open` goes to where the service is set up.
 */
export type ConnectionActionKind = "connect" | "reconnect" | "replace" | "disconnect" | "open";

export interface ConnectionCard {
  id: ConnectionCardId;
  name: string;
  /** What Foundry uses it for, in one line. */
  uses: string;
  state: ConnectionCardState;
  status: string;
  detail: string | null;
  action: { kind: ConnectionActionKind; label: string } | null;
  /** Needs an Admin to change. Google is each person's own, so anyone may. */
  adminOnly: boolean;
}

export const CONNECTION_CARD_ORDER: readonly ConnectionCardId[] = ["slack", "google", "email", "github", "jira", "ai"];

const AI_LABEL: Record<string, string> = { ANTHROPIC: "Claude", OPENAI: "OpenAI", GEMINI: "Gemini", LOCAL: "local model" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function brokenStatus(at: string | null): string {
  const day = brokenOnLabel(at);
  return day ? `Needs reconnecting: access was revoked on ${day}` : "Needs reconnecting: access was revoked";
}

export function slackCard(s: ConnectionsServices, x: ConnectionsExtras): ConnectionCard {
  const base = { id: "slack" as const, name: "Slack", uses: "Standups, client channels and Dispatch answers in your own Slack.", adminOnly: true };
  const broken = Boolean(x.slack.brokenAt) || s.slack.needsReconnect;
  if (broken) {
    return {
      ...base,
      state: "needs_reconnect",
      status: brokenStatus(x.slack.brokenAt),
      detail: s.slack.configured ? x.slack.brokenReason : "Slack isn't available on this server yet, so it can't be reconnected here.",
      action: s.slack.configured ? { kind: "reconnect", label: "Reconnect" } : null,
    };
  }
  const team = s.slack.teamName ? `${s.slack.teamName}'s Slack` : "your Slack";
  const channels = x.slack.channelCount > 0 ? ` · ${plural(x.slack.channelCount, "channel", "channels")}` : "";
  if (s.slack.connected && s.slack.viaFoundryApp) {
    return { ...base, state: "connected", status: `Connected to ${team}${channels}`, detail: null, action: { kind: "disconnect", label: "Disconnect" } };
  }
  if (s.slack.connected) {
    return {
      ...base,
      state: "connected",
      status: `Connected to ${team}${channels}`,
      detail: "Set up with a pasted token. The Foundry app is simpler to keep working.",
      action: s.slack.configured ? { kind: "replace", label: "Use the Foundry app" } : null,
    };
  }
  if (!s.slack.configured) return { ...base, state: "unavailable", status: "Not available yet", detail: null, action: null };
  return { ...base, state: "not_connected", status: "Not connected", detail: null, action: { kind: "connect", label: "Connect" } };
}

export function googleCard(s: ConnectionsServices, x: ConnectionsExtras): ConnectionCard {
  const base = {
    id: "google" as const,
    name: "Google",
    uses: "Your calendar on the Desk and in Dispatch, and copies of documents in your Drive. Each person connects their own.",
    adminOnly: false,
  };
  const people = x.google.people > 0 ? `${x.google.peopleConnected} of ${plural(x.google.people, "person", "people")} connected` : null;
  if (s.google.connected) {
    const extra = s.google.tier === 2 ? "Calendar, Drive and Gmail" : "Calendar and Drive";
    return {
      ...base,
      state: "connected",
      status: `Connected as ${s.google.email ?? "you"}`,
      detail: [extra, people].filter(Boolean).join(" · "),
      action: { kind: "disconnect", label: "Disconnect" },
    };
  }
  if (!s.google.configured) return { ...base, state: "unavailable", status: "Not available yet", detail: null, action: null };
  return { ...base, state: "not_connected", status: "Not connected", detail: people, action: { kind: "connect", label: "Connect Google" } };
}

export function emailCard(x: ConnectionsExtras): ConnectionCard {
  const base = { id: "email" as const, name: "Email sending", uses: "Invites, sign-off requests and emails to your clients.", adminOnly: true };
  if (x.email.mode === "own") {
    const how = x.email.provider === "RESEND" ? "Resend" : "your own mail server";
    return {
      ...base,
      state: "connected",
      status: x.email.fromAddress ? `Sending from ${x.email.fromAddress}` : "Sending with your own settings",
      detail: `Through ${how}.`,
      action: { kind: "open", label: "Change" },
    };
  }
  if (x.email.mode === "foundry") {
    return {
      ...base,
      state: "connected",
      status: "Sending from Foundry's address",
      detail: "Replies come back to you. Send from your own address under Advanced.",
      action: { kind: "open", label: "Use your own address" },
    };
  }
  return { ...base, state: "not_connected", status: "Not set up", detail: null, action: { kind: "open", label: "Set up" } };
}

export function githubCard(s: ConnectionsServices, x: ConnectionsExtras): ConnectionCard {
  const base = {
    id: "github" as const,
    name: "GitHub",
    uses: "Lets Dispatch read code, check repository links and review changes, only where your token can see.",
    adminOnly: true,
  };
  if (x.github.brokenAt || s.github.needsReconnect) {
    return { ...base, state: "needs_reconnect", status: brokenStatus(x.github.brokenAt), detail: x.github.brokenReason, action: { kind: "reconnect", label: "Reconnect" } };
  }
  if (s.github.connected) {
    return {
      ...base,
      state: "connected",
      status: `Connected as ${s.github.login ?? "GitHub"}${s.github.detail ? ` · ${s.github.detail}` : ""}`,
      detail: null,
      action: { kind: "disconnect", label: "Disconnect" },
    };
  }
  return { ...base, state: "not_connected", status: "Not connected", detail: null, action: { kind: "connect", label: "Connect" } };
}

export function jiraCard(x: ConnectionsExtras): ConnectionCard {
  const base = { id: "jira" as const, name: "Jira", uses: "Mirrors a client's own Jira project onto their board in Portal.", adminOnly: true };
  if (!x.jira.configured) return { ...base, state: "unavailable", status: "Not available yet", detail: null, action: null };
  const open = { kind: "open" as const, label: "Open Portal" };
  if (x.jira.needsReconnect > 0) {
    return {
      ...base,
      state: "needs_reconnect",
      status: `Needs reconnecting for ${plural(x.jira.needsReconnect, "client", "clients")}`,
      detail: "Send the client a new connect link from their page in Portal.",
      action: open,
    };
  }
  if (x.jira.connected > 0) {
    return { ...base, state: "connected", status: `Connected for ${plural(x.jira.connected, "client", "clients")}`, detail: null, action: open };
  }
  return {
    ...base,
    state: "not_connected",
    status: "Not connected",
    detail: "Each client connects their own Jira from their page in Portal.",
    action: open,
  };
}

export function aiCard(x: ConnectionsExtras): ConnectionCard {
  const base = { id: "ai" as const, name: "AI", uses: "Writing proposals, summarising calls and answering in Dispatch.", adminOnly: true };
  if (x.ai.mode === "own") {
    return {
      ...base,
      state: "connected",
      status: `Using your own ${AI_LABEL[x.ai.provider] ?? "AI"} key`,
      detail: "You pay the provider directly.",
      action: { kind: "connect", label: "Replace key" },
    };
  }
  if (x.ai.mode === "foundry") {
    return {
      ...base,
      state: "connected",
      status: "Using Foundry's AI",
      detail: "Included with your plan. Nothing to set up.",
      action: { kind: "connect", label: "Use your own key" },
    };
  }
  return {
    ...base,
    state: "not_connected",
    status: "Not set up",
    detail: "Paste a key from Anthropic, OpenAI or Google. You pay that provider directly.",
    action: { kind: "connect", label: "Add a key" },
  };
}

export function connectionCards(s: ConnectionsServices, x: ConnectionsExtras): ConnectionCard[] {
  return [slackCard(s, x), googleCard(s, x), emailCard(x), githubCard(s, x), jiraCard(x), aiCard(x)];
}

/** Slack's connect URL: a token still on the workspace (pasted, or a broken app) needs `replace`. */
export function slackInstallHref(s: ConnectionsServices, from?: "welcome"): string {
  const q = new URLSearchParams();
  if (s.slack.connected && !s.slack.viaFoundryApp) q.set("replace", "1");
  if (from) q.set("from", from);
  const qs = q.toString();
  return `/api/integrations/slack/install${qs ? `?${qs}` : ""}`;
}

/** GitHub's new-token page with Foundry's scopes filled in (a classic token, read access). */
export const GITHUB_NEW_TOKEN_URL = "https://github.com/settings/tokens/new?scopes=repo,read:org&description=Foundry";
