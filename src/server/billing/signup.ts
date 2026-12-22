/**
 * The public sign-up (CLAUDE.md §272): a business starts a free trial on its own.
 *
 * 1. /signup posts the business name, the owner's name, email and password. Nothing is created
 *    yet: a SignupVerification row holds the details (the password only as a bcrypt hash) and the
 *    SHA-256 of a one-use link, which is emailed. Every outcome answers the same way, so the form
 *    can't be used to find out who has an account; an address that already has one is emailed
 *    a "you already have an account" note instead of a link.
 * 2. /signup/verify asks for the password again and posts it with the token. Only then is the
 *    business made (createBusinessWorkspace, the same as Platform's Add business) on a TRIALING
 *    trial, with its owner as Super Admin, and the page signs them in.
 *
 * Asking for the password at step 2 means a mail scanner that opens the link creates nothing,
 * and only the person who chose the password can finish.
 */

import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { businessSlug, planNewBusiness, HOME_WORKSPACE_SLUG, PlatformInputError } from "@/lib/platform-rules";
import { trialEndFrom, DEFAULT_TRIAL_DAYS } from "@/lib/billing-rules";
import { MIN_PASSWORD_LENGTH } from "@/server/auth/password-reset";
import { recordAuditEntry } from "@/server/audit-log";
import { recomputeMember } from "@/server/permissions";
import { escapeHtml, sendWorkspaceEmail } from "@/server/email";
import { createBusinessWorkspace } from "@/server/platform/workspaces";
import { getDefaultPlan } from "@/server/billing/plans";
import { sendWelcomeEmail } from "@/server/welcome";
import { TERMS_VERSION } from "@/lib/legal";

export const SIGNUP_LINK_TTL_MS = 24 * 60 * 60 * 1000;

/** Domains a public sign-up may never use: Gitwork's own people sign in with Google. */
const RESERVED_EMAIL_DOMAINS = new Set(["gitwork.co.uk"]);

export class SignupError extends Error {
  status = 400;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

interface SignupPayload {
  businessName: string;
  ownerName: string;
  passwordHash: string;
  /** The Terms version the owner agreed to on the form (§425), stored on them and the business. */
  termsVersion?: string;
  termsAcceptedAt?: string;
}

export interface SignupRequest {
  businessName: string;
  name: string;
  email: string;
  password: string;
  /** "I agree to the Terms and have read the Privacy notice" (§425). Required. */
  acceptTerms?: boolean;
}

/**
 * Pure: the business name, owner's name and email checked, or a SignupError naming what to fix.
 * The password sign-up and Sign up with Google (§424) both go through it.
 */
export function checkSignupIdentity(input: { businessName: string; name: string; email: string }): {
  businessName: string;
  ownerName: string;
  email: string;
} {
  let plan: ReturnType<typeof planNewBusiness>;
  try {
    plan = planNewBusiness({ name: input.businessName, ownerName: input.name, ownerEmail: input.email });
  } catch (error) {
    throw new SignupError(error instanceof PlatformInputError ? error.message.replace("the owner's email", "your email") : "Check the form.");
  }
  if (!plan.ownerName) throw new SignupError("Add your name.");
  const domain = plan.ownerEmail.split("@")[1] ?? "";
  if (RESERVED_EMAIL_DOMAINS.has(domain)) throw new SignupError("Gitwork people sign in with Google on the sign-in page.");
  if (businessSlug(plan.name) === HOME_WORKSPACE_SLUG || plan.name.trim().toLowerCase() === HOME_WORKSPACE_SLUG) {
    throw new SignupError("Choose a different business name.");
  }
  return { businessName: plan.name, ownerName: plan.ownerName, email: plan.ownerEmail };
}

/** Pure: a checked sign-up, or a SignupError naming what to fix. Exported for tests. */
export function checkSignup(input: SignupRequest): { businessName: string; ownerName: string; email: string } {
  const checked = checkSignupIdentity(input);
  if (input.acceptTerms !== true) throw new SignupError("Tick the box to agree to the Terms and confirm you have read the Privacy notice.");
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new SignupError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (input.password.length > 200) throw new SignupError("Use at most 200 characters.");
  return checked;
}

/** Step 1. Always resolves the same way for a valid form; throws SignupError for an invalid one. */
export async function requestSignup(input: SignupRequest): Promise<void> {
  const checked = checkSignup(input);
  const existing = await prisma.user.findUnique({ where: { email: checked.email }, select: { id: true } });
  if (existing) {
    const result = await sendWorkspaceEmail({
      workspaceId: null,
      to: checked.email,
      subject: "You already have a Foundry account",
      text: `Someone (hopefully you) tried to start a Foundry trial with this address, which already has an account. Sign in at ${appUrl()}/login. If you've forgotten your password, use "Forgot your password?" there.`,
      html: `<p>Someone (hopefully you) tried to start a Foundry trial with this address, which already has an account.</p><p><a href="${escapeHtml(`${appUrl()}/login`)}">Sign in to Foundry</a>. If you've forgotten your password, use "Forgot your password?" there.</p>`,
    });
    if (!result.ok) console.error("[signup] email not sent:", result.error);
    return;
  }

  const token = randomBytes(32).toString("base64url");
  const payload: SignupPayload = {
    businessName: checked.businessName,
    ownerName: checked.ownerName,
    passwordHash: await bcrypt.hash(input.password, 12),
    termsVersion: TERMS_VERSION,
    termsAcceptedAt: new Date().toISOString(),
  };
  // A new request replaces any earlier link for the same address.
  await prisma.signupVerification.updateMany({ where: { email: checked.email, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.signupVerification.create({
    data: {
      email: checked.email,
      tokenHash: hashToken(token),
      payload: payload as unknown as object,
      expiresAt: new Date(Date.now() + SIGNUP_LINK_TTL_MS),
    },
  });

  const link = `${appUrl()}/signup/verify?token=${encodeURIComponent(token)}`;
  const first = checked.ownerName.split(/\s+/)[0] || "there";
  const result = await sendWorkspaceEmail({
    workspaceId: null,
    to: checked.email,
    subject: `Confirm your email to start ${checked.businessName} on Foundry`,
    text: `Hi ${first},\n\nConfirm your email to start your free Foundry trial for ${checked.businessName}. The link works once, for 24 hours:\n\n${link}\n\nIf you didn't ask for this, ignore this email.`,
    html: `<p>Hi ${escapeHtml(first)},</p><p>Confirm your email to start your free Foundry trial for ${escapeHtml(checked.businessName)}. The link works once, for 24 hours:</p><p><a href="${escapeHtml(link)}">Confirm and start your trial</a></p><p>If you didn't ask for this, ignore this email.</p>`,
  });
  if (!result.ok) console.error("[signup] email not sent:", result.error);
}

async function findPending(token: string) {
  if (!token) return null;
  return prisma.signupVerification.findFirst({
    where: { tokenHash: hashToken(token), usedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, payload: true },
  });
}

/** For the verify page: the business and address a link is for, or null when it can't be used. */
export async function lookupSignup(token: string): Promise<{ businessName: string; email: string } | null> {
  const row = await findPending(token);
  if (!row) return null;
  return { businessName: (row.payload as unknown as SignupPayload).businessName, email: row.email };
}

export type CompleteSignupResult = { ok: true; email: string; workspaceId: string } | { ok: false; status: number; error: string };

/** Step 2: confirm the password, then make the business, its owner and their membership. */
export async function completeSignup(token: string, password: string, now: Date = new Date()): Promise<CompleteSignupResult> {
  const invalid: CompleteSignupResult = { ok: false, status: 400, error: "This link has expired or has already been used. Sign up again." };
  const row = await findPending(token);
  if (!row) return invalid;
  const payload = row.payload as unknown as SignupPayload;
  if (!payload?.passwordHash || !(await bcrypt.compare(password, payload.passwordHash))) {
    return { ok: false, status: 400, error: "That isn't the password you chose when you signed up." };
  }
  // Claim the link first, so two submissions can't both make a business.
  const claimed = await prisma.signupVerification.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count !== 1) return invalid;
  if (await prisma.user.findUnique({ where: { email: row.email }, select: { id: true } })) {
    return { ok: false, status: 409, error: "That email already has a Foundry account. Sign in instead." };
  }
  const made = await createSignupBusiness({
    email: row.email,
    ownerName: payload.ownerName,
    businessName: payload.businessName,
    passwordHash: payload.passwordHash,
    via: "signup",
    now,
    terms: payload.termsVersion
      ? { version: payload.termsVersion, acceptedAt: payload.termsAcceptedAt ? new Date(payload.termsAcceptedAt) : now }
      : null,
  });
  return { ok: true, email: made.email, workspaceId: made.workspaceId };
}

/**
 * Makes the business on a free trial, its owner (Super Admin) and their membership, then sends
 * the welcome email. The caller has already proved the email: by the emailed link, or by Google
 * saying it is verified (§424). `passwordHash` is null for an owner who signs in with Google.
 */
export async function createSignupBusiness(input: {
  email: string;
  ownerName: string;
  businessName: string;
  passwordHash: string | null;
  via: "signup" | "signup-google";
  now: Date;
  /** The Terms the owner agreed to (§425); stored on them and on the business. */
  terms?: { version: string; acceptedAt: Date } | null;
}): Promise<{ email: string; workspaceId: string; userId: string }> {
  const { now } = input;
  const payload = { businessName: input.businessName, ownerName: input.ownerName };
  const row = { email: input.email };
  const plan = await getDefaultPlan();
  const trialEndsAt = trialEndFrom(now, plan?.trialDays ?? DEFAULT_TRIAL_DAYS);
  const workspace = await createBusinessWorkspace({
    name: payload.businessName,
    baseSlug: businessSlug(payload.businessName),
    modules: plan?.modules ?? null,
    billing: { planId: plan?.id ?? null, trialEndsAt },
  });
  const user = await prisma.user.create({
    data: {
      email: row.email,
      name: payload.ownerName,
      passwordHash: input.passwordHash,
      ...(input.terms ? { termsAcceptedVersion: input.terms.version, termsAcceptedAt: input.terms.acceptedAt } : {}),
      memberships: { create: { workspaceId: workspace.id, role: "SUPER_ADMIN", permissions: [] } },
    },
    select: { id: true, email: true, memberships: { select: { id: true } } },
  });
  for (const m of user.memberships) await recomputeMember(m.id).catch(() => undefined);
  // The business accepted the Terms through its owner (§425).
  if (input.terms) {
    await prisma.workspace.update({
      where: { id: workspace.id },
      data: { termsAcceptedVersion: input.terms.version, termsAcceptedAt: input.terms.acceptedAt, termsAcceptedById: user.id },
      select: { id: true },
    });
  }
  await recordAuditEntry({
    workspaceId: workspace.id,
    actorId: user.id,
    action: "platform.workspace.created",
    target: `workspace.${workspace.slug}`,
    after: { name: payload.businessName, slug: workspace.slug, ownerEmail: row.email, modules: workspace.modules, via: input.via, planId: plan?.id ?? null },
  });
  // What to do first (§274). Never throws, so a mail failure can't undo the business.
  await sendWelcomeEmail({ workspaceId: workspace.id, to: user.email, ownerName: payload.ownerName, trialEndsAt });
  return { email: user.email, workspaceId: workspace.id, userId: user.id };
}
