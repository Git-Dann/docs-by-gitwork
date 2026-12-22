/**
 * support-reply.ts — per-source reply dispatcher for Care
 *
 * `sendReply(convId, clientId, body)` looks up the conversation source and
 * dispatches to the right channel:
 *  - DISCORD: existing bot-token helper
 *  - GMAIL:   Google service-account + gmail.send (same auth as ingest)
 *  - others:  manual — returns { sent: false, manual: true } so the UI can
 *             show a copy-to-clipboard fallback rather than silently failing
 */

import { prisma } from "@/lib/prisma";
/*
 * ⚠️ These dispatchers filtered `health: "CONNECTED"`, so a connector that had degraded made
 * Care answer "No connected email mailbox for this client" — a statement about the CLIENT that
 * was simply false, and the opposite of the honest one. The send is attempted now and fails with
 * the provider's own reason, which is what an operator can act on (§35). Only NEEDS_SETUP, a
 * connector nobody finished configuring, genuinely cannot send.
 */
import { SENDABLE_CONNECTION } from "@/lib/care-connector-health";
import { google } from "googleapis";
import { sendDiscordMessage } from "./discord-sync";
import { decryptScraperConfig } from "./support";
import { readSecret } from "@/server/stored-secret";
import { resolveCustomer, parseAddressLabel } from "./support-channels/identity";
import { extractGmailBodyText } from "./support-channels/shared";

export type ReplyResult =
  // Delivered on an automated channel. `externalId` is the provider's id for the sent message
  // when it gives one (§430): stored on the message so the next sync doesn't import it again.
  | { sent: true; manual: false; externalId?: string | null }
  // Source has no automated send path — the reply is logged and the operator sends it
  // out-of-band (App Store Connect, etc.). The UI shows a copy-to-clipboard fallback.
  | { sent: false; manual: true; reason: string }
  // We attempted a real send on a sendable channel and it FAILED — the caller must
  // surface this rather than persist a message the customer never received.
  | { sent: false; manual: false; reason: string };

/** Sources the UI should offer a real Send button for. */
export const SENDABLE_SOURCES = new Set(["discord", "gmail", "app_reviews", "imap"]);

/** Google Play caps a developer reply at 350 characters (AndroidPublisher API). */
export const PLAY_REPLY_MAX_CHARS = 350;

export async function sendReply(
  convId: string,
  clientId: string,
  body: string,
): Promise<ReplyResult> {
  const conv = await prisma.supportConversation.findUnique({
    where: { id: convId },
    select: { source: true, externalId: true, subject: true, customerLabel: true },
  });
  if (!conv?.externalId) {
    return { sent: false, manual: false, reason: "No external ID on conversation" };
  }

  switch (conv.source) {
    case "DISCORD":     return discordReply(clientId, conv.externalId, body);
    case "GMAIL":       return gmailReply(clientId, conv.externalId, conv.subject, body);
    case "APP_REVIEWS": return appReviewReply(clientId, conv.externalId, body);
    case "IMAP":        return imapReplyDispatch(clientId, conv.externalId, body);
    default:
      return { sent: false, manual: true, reason: `${conv.source} requires a manual reply` };
  }
}

// ─── IMAP / SMTP ───────────────────────────────────────────────────────────────

async function imapReplyDispatch(
  clientId: string,
  externalId: string,
  body: string,
): Promise<ReplyResult> {
  const conn = await prisma.accountConnection.findFirst({
    where: { clientId, source: "IMAP", ...SENDABLE_CONNECTION },
    select: { id: true },
  });
  if (!conn) {
    return { sent: false, manual: false, reason: "No connected email (IMAP/SMTP) mailbox for this client" };
  }
  try {
    const { buildSyncContext } = await import("./support-sync");
    const { sendImapReply } = await import("./support-channels/imap");
    const ctx = await buildSyncContext(conn.id);
    const messageId = await sendImapReply(ctx, externalId, body);
    return { sent: true, manual: false, externalId: messageId ?? null };
  } catch (err) {
    return { sent: false, manual: false, reason: `Email reply failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// ─── App reviews (Google Play reply supported; App Store needs Connect API creds) ─

async function appReviewReply(
  clientId: string,
  externalId: string,
  body: string,
): Promise<ReplyResult> {
  // App Store responses require the App Store Connect API (issuer ID + key ID + .p8
  // private key with JWT auth) — credentials we don't capture on this connector yet.
  if (externalId.startsWith("appstore:")) {
    return {
      sent: false,
      manual: true,
      reason: "App Store responses need App Store Connect API credentials (not yet configured) — reply in App Store Connect",
    };
  }

  if (!externalId.startsWith("playstore:")) {
    return { sent: false, manual: false, reason: "Unrecognised app-review id" };
  }

  // externalId = "playstore:<packageName>:<reviewId>". Package names never contain a
  // colon, but Play reviewIds do (e.g. "gp:AOqp…"), so split only on the first colon.
  const rest = externalId.slice("playstore:".length);
  const firstColon = rest.indexOf(":");
  if (firstColon === -1) {
    return { sent: false, manual: false, reason: "Malformed Play review id" };
  }
  const packageName = rest.slice(0, firstColon);
  const reviewId = rest.slice(firstColon + 1);

  const trimmed = body.trim();
  if (trimmed.length > PLAY_REPLY_MAX_CHARS) {
    return {
      sent: false,
      manual: false,
      reason: `Google Play replies are limited to ${PLAY_REPLY_MAX_CHARS} characters (yours is ${trimmed.length}).`,
    };
  }

  const conn = await prisma.accountConnection.findFirst({
    where: { clientId, source: "APP_REVIEWS", ...SENDABLE_CONNECTION },
    select: { scraperConfig: true },
  });
  const cfg = decryptScraperConfig(conn?.scraperConfig as Record<string, unknown> | null) as { serviceAccountJson?: string } | null;
  if (!cfg?.serviceAccountJson) {
    return { sent: false, manual: false, reason: "Play Store service account not configured on the connector" };
  }

  try {
    const credentials = JSON.parse(cfg.serviceAccountJson) as Record<string, unknown>;
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ["https://www.googleapis.com/auth/androidpublisher"],
    });
    const authClient = await auth.getClient();
    const publisher = google.androidpublisher({
      version: "v3",
      auth: authClient as Parameters<typeof google.androidpublisher>[0]["auth"],
    });

    await publisher.reviews.reply({
      packageName,
      reviewId,
      requestBody: { replyText: trimmed },
    });

    return { sent: true, manual: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { sent: false, manual: false, reason: `Play reply failed: ${msg}` };
  }
}

// ─── Discord ─────────────────────────────────────────────────────────────────

async function discordReply(
  clientId: string,
  channelId: string,
  body: string,
): Promise<ReplyResult> {
  const conn = await prisma.accountConnection.findFirst({
    where: { clientId, source: "DISCORD", ...SENDABLE_CONNECTION },
    select: { scraperConfig: true },
  });
  const cfg = decryptScraperConfig(conn?.scraperConfig as Record<string, unknown> | null) as { botToken?: string } | null;
  if (!cfg?.botToken) {
    return { sent: false, manual: false, reason: "Discord bot token not configured" };
  }
  try {
    await sendDiscordMessage(channelId, cfg.botToken, body);
    return { sent: true, manual: false };
  } catch (err) {
    return { sent: false, manual: false, reason: `Discord reply failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// ─── Gmail ───────────────────────────────────────────────────────────────────

async function gmailReply(
  clientId: string,
  threadId: string,
  subject: string,
  body: string,
): Promise<ReplyResult> {
  // Resolve workspace service account + impersonation email via the client relation
  const supportClient = await prisma.supportClient.findUnique({
    where: { id: clientId },
    select: {
      workspace: {
        select: { googleServiceAccountJson: true, googleSubjectEmail: true },
      },
    },
  });
  const ws = supportClient?.workspace;
  if (!ws?.googleServiceAccountJson) {
    return { sent: false, manual: false, reason: "Gmail service account not configured on workspace" };
  }

  // Check GMAIL connection for per-connection impersonation override
  const conn = await prisma.accountConnection.findFirst({
    where: { clientId, source: "GMAIL", ...SENDABLE_CONNECTION },
    select: { scraperConfig: true },
  });
  const connCfg = decryptScraperConfig(conn?.scraperConfig as Record<string, unknown> | null) as { impersonateEmail?: string; intakeAddress?: string } | null;
  const fromEmail =
    connCfg?.impersonateEmail ??
    connCfg?.intakeAddress ??
    ws.googleSubjectEmail ??
    null;

  if (!fromEmail) {
    return { sent: false, manual: false, reason: "No Gmail inbox configured (set 'Inbox to read' on the connector)" };
  }

  try {
    const credentials = JSON.parse(readSecret(ws.googleServiceAccountJson) ?? "") as Record<string, unknown>;
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.send",
      ],
      clientOptions: { subject: fromEmail },
    });
    const gmailAuth = (await auth.getClient()) as Parameters<typeof google.gmail>[0]["auth"];
    const gmail = google.gmail({ version: "v1", auth: gmailAuth });

    // §430: the stored customerLabel is a display name only (the adapter strips the address), so
    // `To: <label>` was not an address and every Gmail reply failed. The address isn't stored
    // anywhere, so it is read from the thread itself: the newest message not sent by us.
    const recipient = await gmailReplyRecipient(gmail, threadId, fromEmail, connCfg?.intakeAddress ?? null);
    if (!recipient) {
      return { sent: false, manual: false, reason: "Could not find the customer's email address on this Gmail thread" };
    }

    const replySubject = /^re:/i.test(subject) ? subject : `Re: ${subject}`;
    const mime = [
      `From: ${stripHeaderBreaks(fromEmail)}`,
      `To: ${recipient.address}`,
      ...(recipient.messageId
        ? [`In-Reply-To: ${recipient.messageId}`, `References: ${recipient.messageId}`]
        : []),
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: 8bit",
      `Subject: ${encodeMimeHeader(replySubject)}`,
      "",
      body,
    ].join("\r\n");

    const res = await gmail.users.messages.send({
      userId: "me",
      requestBody: { raw: Buffer.from(mime).toString("base64url"), threadId },
    });

    // The Gmail message id is what the sync dedupes a thread's messages on.
    return { sent: true, manual: false, externalId: res.data.id ?? null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { sent: false, manual: false, reason: `Gmail send failed: ${msg}` };
  }
}

// ─── Gmail helpers (§430) ─────────────────────────────────────────────────────

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** Remove CR/LF so a value can't start a header of its own. */
function stripHeaderBreaks(v: string): string {
  return v.replace(/[\r\n]+/g, " ").trim();
}

/**
 * RFC 2047-encode a header value that isn't plain ASCII (§430). Gmail rejects or mangles a raw
 * UTF-8 Subject; an encoded-word is at most 75 characters, so a long value is split into
 * several, on character boundaries, folded onto continuation lines.
 */
export function encodeMimeHeader(value: string): string {
  const clean = stripHeaderBreaks(value);
  if (PRINTABLE_ASCII.test(clean)) return clean;
  const words: string[] = [];
  let chunk = "";
  for (const ch of clean) {
    // 45 bytes of UTF-8 → 60 base64 characters, + 12 for `=?UTF-8?B?` `?=` = 72 ≤ 75.
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

type GmailHeader = { name?: string | null; value?: string | null };
type GmailThreadMessage = { id?: string | null; payload?: { headers?: GmailHeader[] | null } | null };

function header(msg: GmailThreadMessage, name: string): string {
  const lower = name.toLowerCase();
  return msg.payload?.headers?.find((h) => (h.name ?? "").toLowerCase() === lower)?.value ?? "";
}

const SIMPLE_ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/**
 * Who a Care reply on a Gmail thread goes to (§430), picked from the thread's own messages:
 * the newest message not sent by the mailbox, its Reply-To when it has a usable one, else the
 * customer `resolveCustomer` finds (which looks past a contact-form forwarder into the body).
 * Pure apart from `loadBody`, so it can be tested without Gmail.
 */
export async function pickGmailRecipient(
  messages: GmailThreadMessage[],
  mailbox: string,
  mailboxName: string | null,
  loadBody: (id: string) => Promise<string>,
): Promise<{ address: string; messageId: string | null } | null> {
  const own = mailbox.trim().toLowerCase();
  const inbound = [...messages].reverse().find((m) => {
    const from = parseAddressLabel(header(m, "From")).address;
    return from && from !== own;
  });
  if (!inbound) return null;
  const messageId = stripHeaderBreaks(header(inbound, "Message-ID")) || null;
  const usable = (a: string | null | undefined): string | null =>
    a && a !== own && SIMPLE_ADDRESS.test(a) ? a : null;

  const replyTo = usable(parseAddressLabel(header(inbound, "Reply-To")).address);
  const ctx = { mailboxAddress: own, mailboxName };
  const fromText = header(inbound, "From");
  const subject = header(inbound, "Subject");
  let who = resolveCustomer({ fromText, subject }, ctx);
  if (!who.viaForwarder) {
    const address = replyTo ?? usable(who.email);
    return address ? { address, messageId } : null;
  }
  // Forwarded by the mailbox or a no-reply sender: Reply-To is usually the real person.
  if (replyTo) return { address: replyTo, messageId };
  const fromAddress = parseAddressLabel(fromText).address;
  if (inbound.id) {
    const body = await loadBody(inbound.id).catch(() => "");
    who = resolveCustomer({ fromText, subject, body }, ctx);
  }
  // Only an address found past the forwarder counts — never the forwarder or no-reply itself.
  const found = usable(who.email);
  return found && found !== fromAddress ? { address: found, messageId } : null;
}

async function gmailReplyRecipient(
  gmail: ReturnType<typeof google.gmail>,
  threadId: string,
  mailbox: string,
  mailboxName: string | null,
) {
  const thread = await gmail.users.threads.get({
    userId: "me",
    id: threadId,
    format: "metadata",
    metadataHeaders: ["From", "Reply-To", "Subject", "Message-ID"],
  });
  return pickGmailRecipient(thread.data.messages ?? [], mailbox, mailboxName, async (id) => {
    const r = await gmail.users.messages.get({ userId: "me", id, format: "full" });
    return extractGmailBodyText(r.data);
  });
}
