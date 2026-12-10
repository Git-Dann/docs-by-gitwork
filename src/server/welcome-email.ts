/**
 * The welcome email a new business's owner gets (CLAUDE.md §274). Pure, so the test can read
 * exactly what is sent. Only ever built for a new business: the callers are the public sign-up
 * and Platform → Add business, and Gitwork can be neither.
 *
 * Branded with the workspace's identity (§271): its name, its mark and its small print. A brand
 * new business usually has only its name, so that is what the email leans on.
 */

import type { WorkspaceIdentity } from "@/lib/workspace-identity";
import { emailBrandFor } from "@/server/email-templates";
import { escapeHtml } from "@/server/email";

export interface WelcomeEmailInput {
  identity: WorkspaceIdentity;
  /** The owner's first name, or null. */
  firstName: string | null;
  /** Where the button goes: /app/welcome, or the invite link for a business we made. */
  actionUrl: string;
  actionLabel: string;
  /** One line above the button, e.g. how long an invite link works. */
  actionNote?: string | null;
  /** Set only for a TRIALING business. */
  trialEndsAt?: Date | null;
  appOrigin: string;
  now?: Date;
}

/** The first things to do, in the welcome page's order. */
export const WELCOME_FIRST_STEPS = [
  "Add your logo, name and colour, so documents and client pages look like you.",
  "Invite your team, each with the role they need.",
  "Connect Slack and Google, and add an AI key to turn the AI features on.",
  "Add your first client, or a sample one to look round with.",
] as const;

function trialLine(trialEndsAt: Date, now: Date): string {
  const days = Math.max(0, Math.ceil((trialEndsAt.getTime() - now.getTime()) / 86_400_000));
  const date = trialEndsAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
  return `Your free trial runs for ${days} ${days === 1 ? "day" : "days"}, until ${date}. No card is needed until then.`;
}

export function renderWelcomeEmail(input: WelcomeEmailInput): { subject: string; text: string; html: string } {
  const now = input.now ?? new Date();
  const { identity } = input;
  const product = identity.productName;
  const business = identity.companyName;
  const brand = emailBrandFor(identity, input.appOrigin);
  const hi = `Hi ${input.firstName?.trim() || "there"},`;
  const intro = `${product} for ${business} is ready. Here is what to do first. The welcome page walks you through each step, and every step can be skipped.`;
  const trial = input.trialEndsAt ? trialLine(input.trialEndsAt, now) : null;
  const subject = `Welcome to ${product}: getting ${business} set up`;

  const text = [
    hi,
    "",
    intro,
    "",
    ...WELCOME_FIRST_STEPS.map((s, i) => `${i + 1}. ${s}`),
    "",
    ...(input.actionNote ? [input.actionNote, ""] : []),
    `${input.actionLabel}: ${input.actionUrl}`,
    ...(trial ? ["", trial] : []),
  ].join("\n");

  const p = (body: string) =>
    `<p style="margin:0 0 16px 0;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#1A1A1E;">${body}</p>`;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#F2EDE4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F2EDE4;"><tbody><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background-color:#FFFFFF;border:1px solid #EAE5DC;border-radius:6px;"><tbody>
<tr><td style="padding:32px 32px 8px 32px;">
${brand.logoUrl ? `<img src="${escapeHtml(brand.logoUrl)}" width="42" height="42" alt="${escapeHtml(brand.name)}" style="display:block;width:42px;height:42px;border:0;border-radius:50%;margin-bottom:24px;">` : ""}
<p style="margin:0 0 12px 0;font-family:'JetBrains Mono',Menlo,Consolas,monospace;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;color:#6B6B6B;">Welcome</p>
${p(escapeHtml(hi))}
${p(escapeHtml(intro))}
<ol style="margin:0 0 20px 0;padding-left:20px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#1A1A1E;">
${WELCOME_FIRST_STEPS.map((s) => `<li style="margin:0 0 6px 0;">${escapeHtml(s)}</li>`).join("\n")}
</ol>
${input.actionNote ? p(escapeHtml(input.actionNote)) : ""}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px 0;"><tbody><tr><td align="center" bgcolor="#1D4ED8" style="border-radius:4px;">
<a href="${escapeHtml(input.actionUrl)}" style="display:inline-block;padding:14px 28px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(input.actionLabel)}</a>
</td></tr></tbody></table>
${trial ? p(escapeHtml(trial)) : ""}
</td></tr>
${brand.footerHtml ? `<tr><td style="padding:0 32px 28px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #EAE5DC;"><tbody><tr><td style="padding:16px 0 0 0;font-family:'JetBrains Mono',Menlo,Consolas,monospace;font-size:10px;line-height:1.9;color:#6B6B6B;">${brand.footerHtml}</td></tr></tbody></table></td></tr>` : ""}
</tbody></table>
</td></tr></tbody></table>
</body></html>`;

  return { subject, text, html };
}
