import { prisma } from "@/lib/prisma";
import { isAtLeast, isSuperAdmin } from "@/types/auth";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import nodemailer from "nodemailer";
import { readSmtpPassword } from "@/server/smtp-password";
import { readSecret } from "@/server/stored-secret";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";

// Workspace email. Reads the config from the DB on each send — it is small and
// infrequent, so no cache. Two providers, chosen in Settings → Integrations → Email:
// Resend (an API key) and SMTP (any provider, e.g. Google Workspace with an app
// password). Returns { ok: false } on missing config so callers can fire-and-forget;
// callers that care should log the error, because nothing else will.

type SendResult = { ok: true; id: string } | { ok: false; error: string };

export type EmailMessage = {
  /** null: no workspace yet (a public sign-up, §272), so the server's own SMTP account sends it. */
  workspaceId: string | null;
  to: string | string[];
  subject: string;
  html: string;
  /** Plain-text fallback. If omitted, Resend renders it from the HTML. */
  text?: string;
  /** Override the default reply-to header. */
  replyTo?: string;
  /** Files to attach. `content` is the raw bytes. */
  attachments?: { filename: string; content: Uint8Array }[];
};

export async function sendWorkspaceEmail(msg: EmailMessage): Promise<SendResult> {
  const ws = msg.workspaceId === null ? null : await prisma.workspace.findUnique({
    where: { id: msg.workspaceId },
    select: {
      name: true,
      slug: true,
      emailProvider: true,
      emailApiKey: true,
      emailFromAddress: true,
      emailFromName: true,
      emailReplyTo: true,
      emailSmtpHost: true,
      emailSmtpPort: true,
      emailSmtpUser: true,
      emailSmtpPassword: true,
    },
  });

  const replyTo = msg.replyTo ?? ws?.emailReplyTo ?? undefined;
  const toList = Array.isArray(msg.to) ? msg.to : [msg.to];

  try {
    // Nothing chosen in Settings: use the server's own SMTP account (SMTP_* in the
    // VPS .env, the Gmail account the e-sign emails already send from). Without this,
    // every workspace email was skipped until someone filled in Settings, silently.
    if (!ws?.emailProvider && !ws?.emailApiKey) {
      const isGitwork = ws?.slug === HOME_WORKSPACE_SLUG;
      // Another business, or a sign-up with no business yet, goes through Foundry's own
      // platform sender when one is set (§372), so Gitwork's mailbox only ever sends
      // Gitwork's mail. Until it is set, the old route below still delivers.
      const platform = isGitwork ? null : platformSender();
      if (platform) {
        const from = ws ? viaFoundryFrom(ws.name ?? "", platform.from) : platform.from;
        return platform.kind === "resend"
          ? await sendViaResend(platform.apiKey, { from, replyTo, toList, msg })
          : await sendViaSmtp(platform, { from, replyTo, toList, msg });
      }
      const env = envSmtp();
      if (!env) return { ok: false, error: "Email is not configured: set it in Settings → Integrations → Email" };
      // Another business's email goes out as "{its name} via Foundry", from the server's own
      // address (§273). Gitwork's keeps SMTP_FROM exactly.
      const from = ws?.slug && !isGitwork ? viaFoundryFrom(ws.name ?? "", env.from) : env.from;
      return await sendViaSmtp(env, { from, replyTo, toList, msg });
    }

    if (!ws.emailFromAddress) {
      return { ok: false, error: "Workspace email is not configured: no from address" };
    }
    const from = ws.emailFromName
      ? `${ws.emailFromName} <${ws.emailFromAddress}>`
      : ws.emailFromAddress;

    if (ws.emailProvider === "SMTP") {
      const pass = readSmtpPassword(ws.emailSmtpPassword);
      if (!ws.emailSmtpHost || !ws.emailSmtpUser || !pass) {
        return { ok: false, error: "SMTP is selected but the host, username or password is missing" };
      }
      return await sendViaSmtp(
        { host: ws.emailSmtpHost, port: ws.emailSmtpPort ?? 587, user: ws.emailSmtpUser, pass },
        { from, replyTo, toList, msg },
      );
    }
    if (ws.emailProvider && ws.emailProvider !== "RESEND") {
      return { ok: false, error: `Email provider ${ws.emailProvider} is not supported` };
    }
    const resendKey = readSecret(ws.emailApiKey);
    if (!resendKey) {
      return { ok: false, error: "Workspace email is not configured: no Resend API key" };
    }
    return await sendViaResend(resendKey, { from, replyTo, toList, msg });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Unknown email send error",
    };
  }
}

type SmtpServer = { host: string; port: number; user: string; pass: string };

type Envelope = { from: string; replyTo: string | undefined; toList: string[]; msg: EmailMessage };

async function sendViaResend(apiKey: string, { from, replyTo, toList, msg }: Envelope): Promise<SendResult> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: toList,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      reply_to: replyTo,
      ...(msg.attachments?.length
        ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") })) }
        : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    return { ok: false, error: `Resend ${res.status}: ${body.slice(0, 200)}` };
  }
  const data = (await res.json()) as { id?: string };
  return { ok: true, id: data.id ?? "" };
}

export type PlatformSender =
  | { kind: "resend"; apiKey: string; from: string }
  | ({ kind: "smtp"; from: string } & SmtpServer);

/**
 * Foundry's own sending account for businesses that haven't set up their own (§372): a Resend
 * key (`PLATFORM_EMAIL_RESEND_API_KEY`) or an SMTP account (`PLATFORM_SMTP_HOST`, `_PORT`,
 * `_USER`, `_PASSWORD`), always with `PLATFORM_EMAIL_FROM` (an address on a domain that account
 * may send for). Null until both a sender and a from address are set.
 */
export function platformSender(env: Record<string, string | undefined> = process.env): PlatformSender | null {
  const from = env.PLATFORM_EMAIL_FROM?.replace(/\\/g, "").trim();
  if (!from) return null;
  const apiKey = env.PLATFORM_EMAIL_RESEND_API_KEY?.trim();
  if (apiKey) return { kind: "resend", apiKey, from };
  const user = env.PLATFORM_SMTP_USER?.trim();
  const pass = env.PLATFORM_SMTP_PASSWORD?.trim();
  const host = env.PLATFORM_SMTP_HOST?.trim();
  if (!user || !pass || !host) return null;
  return { kind: "smtp", host, port: Number(env.PLATFORM_SMTP_PORT) || 587, user, pass, from };
}

/**
 * `"Acme via Foundry" <the server's address>`: the business's name, Foundry's mailbox. The address
 * stays the server's so SPF and DKIM still pass; only the display name changes.
 */
export function viaFoundryFrom(workspaceName: string, serverFrom: string): string {
  const address = /<([^>]+)>/.exec(serverFrom)?.[1]?.trim() || serverFrom.trim();
  const name = `${workspaceName.replace(/["\\\r\n<>]/g, "").trim() || "Foundry"} via Foundry`;
  return `"${name}" <${address}>`;
}

/** The server-level SMTP account from the environment, or null when it is not set. */
export function envSmtp(env: Record<string, string | undefined> = process.env): (SmtpServer & { from: string }) | null {
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASSWORD?.trim();
  if (!user || !pass) return null;
  // SMTP_FROM is written in the .env as "\"Gitwork\" <foundry@…>"; depending on how
  // the file is parsed the escapes can survive, so strip them rather than send a
  // from-name with backslashes in it.
  const from = env.SMTP_FROM?.replace(/\\/g, "").trim() || user;
  return { host: env.SMTP_HOST?.trim() || "smtp.gmail.com", port: Number(env.SMTP_PORT) || 587, user, pass, from };
}

async function sendViaSmtp(
  server: SmtpServer,
  { from, replyTo, toList, msg }: Envelope,
): Promise<SendResult> {
  const { host, port, user, pass } = server;
  const transport = nodemailer.createTransport({
    host,
    port,
    // 465 is TLS from the first byte; 587 upgrades with STARTTLS, which nodemailer
    // requires here rather than merely attempting.
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  const info = await transport.sendMail({
    from,
    to: toList,
    replyTo,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    attachments: msg.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content) })),
  });
  return { ok: true, id: info.messageId ?? "" };
}

// Every active Admin and Super Admin. Pulse monitor alerts go here; they used to borrow
// the Backstage approver list, which would have sent them to a leave approver too.
export async function listAdminEmails(workspaceId: string): Promise<string[]> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    include: { user: { select: { email: true } } },
  });
  return members.filter((m) => isAtLeast(m.role, "ADMIN")).map((m) => m.user.email);
}

// Who to email about a new expense: Super Admins plus anyone granted `backstage.expenses`.
// Not every leave approver, because most of them can't open the expenses ledger.
export async function listExpenseReviewerEmails(
  workspaceId: string,
  excludeUserId?: string,
): Promise<string[]> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    include: { user: { select: { id: true, email: true } } },
  });
  return members
    .filter((m) => {
      if (excludeUserId && m.user.id === excludeUserId) return false;
      if (isSuperAdmin(m.role)) return true;
      const perms = Array.isArray(m.permissions) ? (m.permissions as string[]) : [];
      return perms.includes("backstage.expenses");
    })
    .map((m) => m.user.email);
}

// Small escape helper for substituting user-supplied content into HTML bodies.
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
