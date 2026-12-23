/**
 * The rest of the second brain for Admins and Super Admins (§244): all of Google Drive they can
 * open, and every Slack channel Foundry has been added to. The client-scoped tools (search_drive,
 * read_slack) stay as they are for everyone else.
 *
 *  - Drive is read with the admin's OWN Google account, so Drive's sharing decides what they see,
 *    exactly as it does in Drive itself.
 *  - Slack is read by Foundry's app, only in channels it's a member of (Dan, 9 Dec: "channels
 *    Foundry already has access to"). A channel shared with a client is marked as such.
 *  - Never in a channel, like the rest of full access (fullAccessRefusal).
 */

import { z } from "zod";
import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import { asSource } from "@/lib/dispatch/prompt";
import { downloadableAsText } from "@/lib/dispatch/drive-guide";
import { cleanChannelName, driveFullTextQuery, gmailBody, gmailQuery, matchesQuery, slackMessageLink, withoutQuotedReply } from "@/lib/dispatch/wide-search";
import { gmailThreadLink, parseFrom } from "@/lib/mail-inbox";
import type { DispatchScope } from "./scope";
import type { DispatchTool, ToolOutcome } from "./tools";
import { fullAccessRefusal } from "./tools-foundry";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

function tool<S extends z.ZodTypeAny>(t: DispatchTool<S>): DispatchTool {
  return t as unknown as DispatchTool;
}

const DRIVE_TEXT_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

async function adminDrive(scope: DispatchScope) {
  // Gitwork's token for Gitwork's people; a business user's own Connect Google with Drive read (§273).
  const { googleAuthForUser, googleProblemFor } = await import("@/server/google-auth");
  const g = await googleAuthForUser(scope.user.id, { needs: ["driveRead"] });
  if (!g.ok) {
    const gitworkWords =
      g.reason === "server_misconfigured"
        ? "Google isn't set up on this server."
        : "Their Google account isn't connected to Foundry, so I can't search Drive for them. They can connect it in Account settings.";
    return { error: googleProblemFor(g, gitworkWords) } as const;
  }
  return { drive: google.drive({ version: "v3", auth: g.client }) } as const;
}

const driveSearch = tool({
  name: "drive_search",
  description:
    "Full access only. Search everything in Google Drive the person can open (all folders and shared drives, not just one client's) for words in a file's name or contents. Returns files with their ids; read one with drive_read.",
  input_schema: obj({ query: { type: "string", description: "Words to find, e.g. 'Wedge contract renewal'." } }, ["query"]),
  schema: z.object({ query: z.string().min(2).max(200) }).strict(),
  status: "Searching Google Drive",
  async run(scope, { query }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const d = await adminDrive(scope);
    if ("error" in d) return { text: d.error ?? "Drive isn't available.", isError: true };
    const res = await d.drive.files
      .list({
        q: driveFullTextQuery(query),
        corpora: "allDrives",
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
        pageSize: 15,
        fields: "files(id,name,mimeType,modifiedTime,owners(displayName))",
      })
      .catch(() => null);
    if (!res) return { text: "Google wouldn't let me search Drive. Their Google connection may need renewing in Account settings.", isError: true };
    const files = res.data.files ?? [];
    if (!files.length) return { text: `Nothing in Drive matches "${query}".` };
    return {
      text: asSource(
        "drive",
        "search",
        files.map((f) => `- [${f.id}] ${f.name} (${(f.mimeType ?? "").replace("application/vnd.google-apps.", "")}, edited ${String(f.modifiedTime ?? "").slice(0, 10)}${f.owners?.[0]?.displayName ? `, ${f.owners[0].displayName}` : ""})`).join("\n"),
      ),
      sources: files.slice(0, 6).map((f) => ({ kind: "drive" as const, id: f.id ?? "", label: f.name ?? "Drive file", href: `https://drive.google.com/open?id=${f.id}` })),
    };
  },
});

const driveRead = tool({
  name: "drive_read",
  description: "Full access only. Read the text of any Drive file the person can open: Google Docs, Sheets (as CSV), Slides, and plain text or Markdown. Pass its id from drive_search.",
  input_schema: obj({ fileId: { type: "string" } }, ["fileId"]),
  schema: z.object({ fileId: z.string().min(5).max(100) }).strict(),
  status: "Reading the Drive file",
  codeSized: true,
  async run(scope, { fileId }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const d = await adminDrive(scope);
    if ("error" in d) return { text: d.error ?? "Drive isn't available.", isError: true };
    const meta = await d.drive.files
      .get({ fileId, fields: "id,name,mimeType,size", supportsAllDrives: true })
      .then((r) => r.data)
      .catch(() => null);
    if (!meta) return { text: "Can't open that file with their Google account.", isError: true };
    const mime = meta.mimeType ?? "";
    let text: string | null = null;
    if (DRIVE_TEXT_EXPORTS[mime]) {
      text = String((await d.drive.files.export({ fileId, mimeType: DRIVE_TEXT_EXPORTS[mime] }, { responseType: "text" })).data ?? "");
    } else if (downloadableAsText(mime, meta.name) && Number(meta.size ?? 0) < 2_000_000) {
      text = String((await d.drive.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "text" })).data ?? "");
    }
    if (text === null) return { text: `I can't read the contents of ${meta.name} (${mime || "unknown type"}). Open it in Drive.` };
    return {
      text: asSource("drive", fileId, `${meta.name}\n\n${text}`),
      sources: [{ kind: "drive", id: fileId, label: meta.name ?? "Drive file", href: `https://drive.google.com/open?id=${fileId}` }],
    };
  },
});

async function slackSetup() {
  const { getSlackBotToken, listConversations } = await import("@/server/slack/client");
  return { getSlackBotToken, listConversations };
}

/** Channels Foundry's app is a member of, with whether each is shared with a client. */
async function memberChannels(token: string) {
  const { listConversations } = await slackSetup();
  const out: { id: string; name: string; shared: boolean }[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const res = await listConversations(token, { cursor, limit: 200 });
    if (!res.ok) break;
    for (const c of res.data.channels ?? []) if (c.is_member) out.push({ id: c.id, name: c.name, shared: Boolean(c.is_ext_shared) });
    cursor = (res.response_metadata as { next_cursor?: string } | undefined)?.next_cursor || undefined;
    if (!cursor) break;
  }
  return out;
}

async function slackToken(scope: DispatchScope): Promise<string | null> {
  const ws = await prisma.workspace.findUnique({ where: { id: scope.user.workspaceId }, select: { slackBotToken: true, slackBotTokenEncrypted: true } });
  const { getSlackBotToken } = await slackSetup();
  return getSlackBotToken(ws);
}

/** Slack user ids to names, best effort. */
async function namesFor(token: string, ids: Iterable<string>): Promise<Map<string, string>> {
  const { usersInfo } = await import("@/server/slack/client");
  const names = new Map<string, string>();
  await Promise.all(
    [...new Set(ids)].slice(0, 30).map(async (id) => {
      const u = await usersInfo(token, id).catch(() => null);
      const n = u?.ok ? u.data.user?.profile?.real_name || u.data.user?.real_name || u.data.user?.name : null;
      if (n) names.set(id, n);
    }),
  );
  return names;
}

const slackSearch = tool({
  name: "slack_search",
  description:
    "Full access only. Search every Slack channel Foundry has been added to for messages containing all the given words, over the last few days (default 14, up to 60). Returns matches with the channel, who said it, when and a link.",
  input_schema: obj(
    {
      query: { type: "string", description: "Words that must all appear, e.g. 'Wedge release date'." },
      days: { type: "integer", minimum: 1, maximum: 60 },
    },
    ["query"],
  ),
  schema: z.object({ query: z.string().min(2).max(200), days: z.number().int().min(1).max(60).optional() }).strict(),
  status: "Searching Slack",
  codeSized: true,
  async run(scope, { query, days }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const token = await slackToken(scope);
    if (!token) return { text: "Slack isn't connected to Foundry.", isError: true };
    const channels = await memberChannels(token);
    if (!channels.length) return { text: "Foundry isn't in any Slack channels yet, so there's nothing to search. Add the Foundry app to a channel to include it." };
    const { conversationHistory } = await import("@/server/slack/client");
    const oldest = String(Math.floor((Date.now() - (days ?? 14) * 86_400_000) / 1000));
    const hits: { channel: (typeof channels)[number]; ts: string; user?: string; text: string }[] = [];
    // A few channels at a time: each is one history call.
    let failed = 0;
    let partly = 0;
    let reached = 0;
    for (let i = 0; i < channels.length && hits.length < 40; i += 6) {
      reached = Math.min(channels.length, i + 6);
      const batch = await Promise.all(
        channels.slice(i, i + 6).map(async (c) => {
          const res = await conversationHistory(token, { channel: c.id, oldest, limit: 200 }).catch(() => null);
          if (!res?.ok) failed++;
          else if ((res.data.messages ?? []).length >= 200) partly++;
          return (res?.ok ? res.data.messages ?? [] : []).filter((m) => !m.subtype && matchesQuery(m.text ?? "", query)).map((m) => ({ channel: c, ts: m.ts, user: m.user, text: m.text ?? "" }));
        }),
      );
      for (const b of batch) hits.push(...b);
    }
    const gaps = [
      failed ? `${failed} channel${failed === 1 ? "" : "s"} couldn't be read` : "",
      partly ? `${partly} busy channel${partly === 1 ? " was" : "s were"} only read back 200 messages` : "",
      reached < channels.length ? `${channels.length - reached} weren't searched, because there were enough matches already` : "",
    ].filter(Boolean);
    const coverage = gaps.length ? ` Not a full search: ${gaps.join("; ")}.` : "";
    if (!hits.length) return { text: `Nothing in the ${channels.length} channels Foundry is in matches "${query}" in the last ${days ?? 14} days.${coverage}` };
    hits.sort((a, b) => Number(b.ts) - Number(a.ts));
    const top = hits.slice(0, 25);
    const names = await namesFor(token, top.map((h) => h.user).filter((u): u is string => Boolean(u)));
    const { formatSlackText } = await import("@/server/slack-channel-updates");
    const rows = top.map((h) => {
      const when = new Date(Number(h.ts) * 1000).toISOString().slice(0, 16).replace("T", " ");
      const text = formatSlackText(h.text, names).replace(/\s+/g, " ").slice(0, 300);
      return `- #${h.channel.name}${h.channel.shared ? " (shared with a client)" : ""} · ${h.user ? names.get(h.user) ?? "someone" : "an app"} · ${when} UTC: ${text} (${slackMessageLink(h.channel.id, h.ts)})`;
    });
    return { text: asSource("slack", "search", `${hits.length} match${hits.length === 1 ? "" : "es"} across ${channels.length} channels.${coverage}\n${rows.join("\n")}`) };
  },
});

const slackChannel = tool({
  name: "slack_channel",
  description: "Full access only. Read the last few days (default 7, up to 30) of one Slack channel Foundry is in, by its name. Without a name, lists the channels Foundry is in.",
  input_schema: obj({ channel: { type: "string", description: "Its name, e.g. 'leadership' or '#client-wedge-internal'." }, days: { type: "integer", minimum: 1, maximum: 30 } }),
  schema: z.object({ channel: z.string().min(1).max(100).optional(), days: z.number().int().min(1).max(30).optional() }).strict(),
  status: "Reading Slack",
  codeSized: true,
  async run(scope, { channel, days }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const token = await slackToken(scope);
    if (!token) return { text: "Slack isn't connected to Foundry.", isError: true };
    const channels = await memberChannels(token);
    if (!channel) {
      return { text: asSource("slack", "channels", channels.length ? channels.map((c) => `- #${c.name}${c.shared ? " (shared with a client)" : ""}`).join("\n") : "Foundry isn't in any channels yet.") };
    }
    const want = cleanChannelName(channel);
    const c = channels.find((x) => x.name.toLowerCase() === want || x.id.toLowerCase() === want);
    if (!c) return { text: `Foundry isn't in a channel called #${want}. Add the Foundry app to it in Slack first, or pick one of the channels it's in.`, isError: true };
    const { conversationHistory } = await import("@/server/slack/client");
    const oldest = String(Math.floor((Date.now() - (days ?? 7) * 86_400_000) / 1000));
    const res = await conversationHistory(token, { channel: c.id, oldest, limit: 200 });
    if (!res.ok) return { text: `Slack wouldn't let me read #${c.name} (${res.error}).`, isError: true };
    const msgs = (res.data.messages ?? []).filter((m) => !m.subtype || m.subtype === "bot_message").reverse();
    const names = await namesFor(token, msgs.map((m) => m.user).filter((u): u is string => Boolean(u)));
    const { formatSlackText } = await import("@/server/slack-channel-updates");
    const rows = msgs.slice(-120).map((m) => `${new Date(Number(m.ts) * 1000).toISOString().slice(5, 16).replace("T", " ")} ${m.user ? names.get(m.user) ?? "someone" : "an app"}: ${formatSlackText(m.text ?? "", names).replace(/\s+/g, " ").slice(0, 400)}`);
    return {
      text: asSource("slack", c.id, `#${c.name}${c.shared ? " (shared with a client)" : ""}, last ${days ?? 7} days, oldest first:\n${rows.join("\n") || "(no messages)"}`),
    } satisfies ToolOutcome;
  },
});

// ─── Gmail (§245): the person's OWN mailbox, read-only, never in a channel ──────────────────

async function ownGmail(scope: DispatchScope) {
  // Gitwork's token for Gitwork's people; a business user's own Connect Google once Gmail is approved (§273).
  const { googleAuthForUser, googleProblemFor } = await import("@/server/google-auth");
  const g = await googleAuthForUser(scope.user.id, { needs: ["gmail"] });
  if (!g.ok) {
    const gitworkWords =
      g.reason === "server_misconfigured"
        ? "Google isn't set up on this server."
        : "Their Google account isn't connected to Foundry, so I can't read their email. They can connect it in Account settings.";
    return { error: googleProblemFor(g, gitworkWords) } as const;
  }
  return { gmail: google.gmail({ version: "v1", auth: g.client }), email: g.email ?? null } as const;
}

const GMAIL_DENIED = "Google wouldn't let me read their email. Their Google connection may need renewing: sign out of Foundry on the web and back in.";

const gmailSearch = tool({
  name: "gmail_search",
  description:
    "Full access only. Search the asker's OWN Gmail (never anyone else's) with Gmail's search syntax, e.g. 'from:harry invoice newer_than:30d' or 'subject:\"renewal\" wedge'. Returns up to 15 messages: who, subject, date, Gmail's preview and an id; read one in full with gmail_read.",
  input_schema: obj({ query: { type: "string", description: "Gmail search, e.g. 'from:client.com newer_than:14d'." } }, ["query"]),
  schema: z.object({ query: z.string().min(1).max(200) }).strict(),
  status: "Searching your email",
  async run(scope, { query }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const g = await ownGmail(scope);
    if ("error" in g) return { text: g.error ?? "Gmail isn't available.", isError: true };
    const list = await g.gmail.users.messages.list({ userId: "me", q: gmailQuery(query), maxResults: 15 }).catch(() => null);
    if (!list) return { text: GMAIL_DENIED, isError: true };
    const ids = (list.data.messages ?? []).map((m) => m.id).filter((id): id is string => !!id);
    if (!ids.length) return { text: `No email matches "${query}".` };
    const details = await Promise.all(
      ids.map((id) => g.gmail.users.messages.get({ userId: "me", id, format: "metadata", metadataHeaders: ["From", "To", "Subject", "Date"] }).catch(() => null)),
    );
    const lines: string[] = [];
    const sources: { kind: "mail"; id: string; label: string; href: string }[] = [];
    for (const d of details) {
      if (!d) continue;
      const h = d.data.payload?.headers ?? [];
      const get = (n: string) => h.find((x) => x.name === n)?.value ?? "";
      const from = parseFrom(get("From"));
      const subject = get("Subject") || "(no subject)";
      const href = gmailThreadLink(d.data.threadId ?? "", g.email);
      lines.push(`- [${d.data.id}] ${get("Date")} · from ${from.name || from.email} · "${subject}" · ${(d.data.snippet ?? "").slice(0, 200)}`);
      if (sources.length < 4) sources.push({ kind: "mail", id: d.data.id ?? "", label: subject, href });
    }
    return { text: asSource("gmail", "search", lines.join("\n")), sources };
  },
});

const gmailRead = tool({
  name: "gmail_read",
  description:
    "Full access only. Read one of the asker's own emails in full by its id from gmail_search, with the rest of its thread (quoted replies cut so nothing is read twice). Attachments are named, not opened.",
  input_schema: obj({ id: { type: "string" } }, ["id"]),
  schema: z.object({ id: z.string().min(5).max(40).regex(/^[A-Za-z0-9]+$/) }).strict(),
  status: "Reading an email",
  codeSized: true,
  async run(scope, { id }) {
    const refusal = fullAccessRefusal(scope);
    if (refusal) return { text: refusal, isError: true };
    const g = await ownGmail(scope);
    if ("error" in g) return { text: g.error ?? "Gmail isn't available.", isError: true };
    const msg = await g.gmail.users.messages.get({ userId: "me", id, format: "minimal" }).catch(() => null);
    if (!msg?.data.threadId) return { text: GMAIL_DENIED, isError: true };
    const thread = await g.gmail.users.threads.get({ userId: "me", id: msg.data.threadId, format: "full" }).catch(() => null);
    if (!thread) return { text: GMAIL_DENIED, isError: true };
    let subject = "";
    let budget = 8000;
    const parts: string[] = [];
    for (const m of (thread.data.messages ?? []).slice(-8)) {
      const h = m.payload?.headers ?? [];
      const get = (n: string) => h.find((x) => x.name === n)?.value ?? "";
      subject ||= get("Subject");
      const body = gmailBody(m.payload);
      const text = withoutQuotedReply(body.text).slice(0, Math.max(500, budget));
      budget -= text.length;
      parts.push(`From: ${get("From")}\nTo: ${get("To")}\nDate: ${get("Date")}${body.attachments.length ? `\nAttachments: ${body.attachments.join(", ")}` : ""}\n\n${text}`);
      if (budget <= 0) break;
    }
    const href = gmailThreadLink(msg.data.threadId, g.email);
    return {
      text: asSource("gmail", id, `Subject: ${subject || "(no subject)"}\n\n${parts.join("\n\n———\n\n")}`),
      sources: [{ kind: "mail", id, label: subject || "Email", href }],
    };
  },
});

export const WIDE_TOOLS: readonly DispatchTool[] = [driveSearch, driveRead, slackSearch, slackChannel, gmailSearch, gmailRead];
