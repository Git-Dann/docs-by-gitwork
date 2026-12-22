/**
 * Billing emails to a business's owners (CLAUDE.md §421), from Foundry itself (workspaceId null:
 * the platform sender), not from the business's own mail settings. Best-effort: a failed send is logged,
 * never thrown, so a webhook is never retried because of an email.
 */

import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { escapeHtml, sendWorkspaceEmail } from "@/server/email";
import { isSuperAdmin } from "@/types/auth";
import { BILLING_PAGE_PATH } from "@/server/billing/stripe";

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

/** The business's owners: its active Super Admins. */
export async function ownerEmails(workspaceId: string): Promise<string[]> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { role: true, user: { select: { email: true } } },
  });
  return members.filter((m) => isSuperAdmin(m.role)).map((m) => m.user.email);
}

/** Pure: the "trial ends in 3 days" email. Exported for tests. */
export function trialEndingEmail(businessName: string, endsAt: Date): { subject: string; text: string; html: string } {
  const day = endsAt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const url = `${appUrl()}${BILLING_PAGE_PATH}`;
  const subject = `Your Foundry trial ends on ${day}`;
  const text = `${businessName}'s free trial of Foundry ends on ${day}. To keep using it after that, add a card in Settings → Billing: ${url}`;
  const html = `<p>${escapeHtml(businessName)}&rsquo;s free trial of Foundry ends on ${escapeHtml(day)}.</p><p>To keep using it after that, <a href="${escapeHtml(url)}">add a card in Settings → Billing</a>.</p>`;
  return { subject, text, html };
}

export async function emailTrialEnding(workspaceId: string, endsAt: Date): Promise<void> {
  try {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
    const to = await ownerEmails(workspaceId);
    if (!ws || !to.length) return;
    const result = await sendWorkspaceEmail({ workspaceId: null, to, ...trialEndingEmail(ws.name, endsAt) });
    if (!result.ok) console.error("[billing] trial email not sent:", result.error);
  } catch (error) {
    console.error("[billing] trial email failed", { workspaceId, error: error instanceof Error ? error.message : error });
  }
}
