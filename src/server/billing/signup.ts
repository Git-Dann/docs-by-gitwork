/**
 * The public sign-up (CLAUDE.md §272, §422). Three ways in, one way a business is made
 * (`createSignupBusiness`):
 *
 * 1. The no-card trial (§272). /signup posts the business name, the owner's name, email and
 *    password. Nothing is created yet: a SignupVerification row holds the details (the password
 *    only as a bcrypt hash) and the SHA-256 of a one-use link, which is emailed. Every outcome
 *    answers the same way, so the form can't be used to find out who has an account; an address
 *    that already has one is emailed a "you already have an account" note instead of a link.
 *    /signup/verify asks for the password again and posts it with the token. Only then is the
 *    business made on a TRIALING trial, with its owner as Super Admin, and the page signs them in.
 *    Asking for the password at step 2 means a mail scanner that opens the link creates nothing.
 * 2. A licence code (§422) rides on the same flow: the code is checked at step 1 and its hash kept
 *    with the details; at step 2 a use is taken and the business is made LICENSED on the code's
 *    plan, no card.
 * 3. Card first (§422, `startSignupCheckout`): for a plan that asks for a card, the details wait in
 *    a SignupVerification row of kind "checkout" while the buyer pays in Stripe Checkout, and the
 *    webhook makes the business (src/server/billing/checkout-signup.ts). That path never had a
 *    password, so the owner is emailed a link to set one.
 */

import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { businessSlug, planNewBusiness, HOME_WORKSPACE_SLUG, PlatformInputError } from "@/lib/platform-rules";
import { trialEndFrom, DEFAULT_TRIAL_DAYS } from "@/lib/billing-rules";
import { checkoutSeats, CheckoutInputError } from "@/lib/pricing-rules";
import { MIN_PASSWORD_LENGTH, issueSetPasswordLink } from "@/server/auth/password-reset";
import { recordAuditEntry } from "@/server/audit-log";
import { recomputeMember } from "@/server/permissions";
import { escapeHtml, sendWorkspaceEmail } from "@/server/email";
import { createBusinessWorkspace, seedNewBusinessTemplates } from "@/server/platform/workspaces";
import { getDefaultPlan, getLivePlan } from "@/server/billing/plans";
import { sendWelcomeEmail } from "@/server/welcome";
import { TERMS_VERSION } from "@/lib/legal";
import {
  LicenceRedeemError,
  checkLicenceCode,
  checkLicenceHash,
  hashLicenceCode,
  licensedWorkspaceData,
  recordRedemption,
  releaseRedemption,
  reserveRedemption,
} from "@/server/billing/licences";

export const SIGNUP_LINK_TTL_MS = 24 * 60 * 60 * 1000;
/** How long a card-first sign-up waits for Stripe before its pending row is no use (§422). */
export const CHECKOUT_PENDING_TTL_MS = 24 * 60 * 60 * 1000;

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
  /** §422: the plan chosen on /pricing (a no-card plan). Absent: the default plan. */
  planId?: string | null;
  /** §422: the SHA-256 of a licence code to redeem when the business is made. */
  licenceCodeHash?: string | null;
  /** The Terms version the owner agreed to on the form (§425), stored on them and the business. */
  termsVersion?: string;
  termsAcceptedAt?: string;
}

/** A card-first sign-up waiting for Stripe (§422). */
export interface CheckoutPayload {
  kind: "checkout";
  businessName: string;
  ownerName: string;
  planId: string;
  seats: number;
  /** The Terms the buyer agreed to on the form (§425), stored when the business is made. */
  termsVersion?: string;
  termsAcceptedAt?: string;
  /** Set once the webhook has made the business. */
  workspaceId?: string;
}

export interface SignupRequest {
  businessName: string;
  name: string;
  email: string;
  password: string;
  planId?: string | null;
  licenceCode?: string | null;
  /** "I agree to the Terms and have read the Privacy notice" (§425). Required. */
  acceptTerms?: boolean;
}

/** Pure: checked business and owner details, or a SignupError naming what to fix. */
export function checkSignupDetails(input: { businessName: string; name: string; email: string }): {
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

/** The same check, by the name Sign up with Google (§424) uses. */
export const checkSignupIdentity = checkSignupDetails;

/** Pure: a checked sign-up, or a SignupError naming what to fix. Exported for tests. */
export function checkSignup(input: SignupRequest): { businessName: string; ownerName: string; email: string } {
  const checked = checkSignupDetails(input);
  if (input.acceptTerms !== true) throw new SignupError("Tick the box to agree to the Terms and confirm you have read the Privacy notice.");
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new SignupError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (input.password.length > 200) throw new SignupError("Use at most 200 characters.");
  return checked;
}

/** A licence code's refusal as the sign-up's own error. */
async function checkSignupLicence(raw: string) {
  try {
    return await checkLicenceCode(raw);
  } catch (error) {
    if (error instanceof LicenceRedeemError) throw new SignupError(error.message);
    throw error;
  }
}

/** Step 1. Always resolves the same way for a valid form; throws SignupError for an invalid one. */
export async function requestSignup(input: SignupRequest): Promise<void> {
  const checked = checkSignup(input);
  // A licence code is checked now, so a mistyped one is said straight away, not after the email.
  const licence = input.licenceCode?.trim() ? await checkSignupLicence(input.licenceCode) : null;
  const existing = await prisma.user.findUnique({ where: { email: checked.email }, select: { id: true } });
  if (existing) {
    const result = await sendWorkspaceEmail({
      workspaceId: null,
      to: checked.email,
      subject: "You already have a Foundry account",
      text: `Someone (hopefully you) tried to start a Foundry trial with this address, which already has an account. Sign in at ${appUrl()}/login. If you've forgotten your password, use "Forgot your password?" there.${licence ? " To use a licence code on your business, enter it in Settings → Billing." : ""}`,
      html: `<p>Someone (hopefully you) tried to start a Foundry trial with this address, which already has an account.</p><p><a href="${escapeHtml(`${appUrl()}/login`)}">Sign in to Foundry</a>. If you've forgotten your password, use "Forgot your password?" there.</p>${licence ? "<p>To use a licence code on your business, enter it in Settings → Billing.</p>" : ""}`,
    });
    if (!result.ok) console.error("[signup] email not sent:", result.error);
    return;
  }

  const token = randomBytes(32).toString("base64url");
  const payload: SignupPayload = {
    businessName: checked.businessName,
    ownerName: checked.ownerName,
    passwordHash: await bcrypt.hash(input.password, 12),
    planId: licence ? null : (input.planId ?? null),
    licenceCodeHash: licence ? hashLicenceCode(licence.canonical) : null,
    termsVersion: TERMS_VERSION,
    termsAcceptedAt: new Date().toISOString(),
  };
  // A new request replaces any earlier link for the same address. Never a card-first "checkout"
  // row (§430): that is a sign-up someone may be paying for right now in Stripe, and marking it
  // used would make their completed Checkout provision nothing (checkout-signup.ts sees usedAt).
  // Filtered here rather than with a JSON path filter, which skips rows with no `kind` at all.
  const earlier = await prisma.signupVerification.findMany({ where: { email: checked.email, usedAt: null }, select: { id: true, payload: true } });
  const replaced = earlier.filter((r) => (r.payload as { kind?: unknown } | null)?.kind !== "checkout").map((r) => r.id);
  if (replaced.length) {
    await prisma.signupVerification.updateMany({ where: { id: { in: replaced }, usedAt: null }, data: { usedAt: new Date() } });
  }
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
  const what = licence ? `start ${checked.businessName} on Foundry with your licence` : `start your free Foundry trial for ${checked.businessName}`;
  const result = await sendWorkspaceEmail({
    workspaceId: null,
    to: checked.email,
    subject: `Confirm your email to start ${checked.businessName} on Foundry`,
    text: `Hi ${first},\n\nConfirm your email to ${what}. The link works once, for 24 hours:\n\n${link}\n\nIf you didn't ask for this, ignore this email.`,
    html: `<p>Hi ${escapeHtml(first)},</p><p>Confirm your email to ${escapeHtml(what)}. The link works once, for 24 hours:</p><p><a href="${escapeHtml(link)}">${licence ? "Confirm and start" : "Confirm and start your trial"}</a></p><p>If you didn't ask for this, ignore this email.</p>`,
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
  const payload = row.payload as unknown as SignupPayload & { kind?: string };
  // A card-first row is never a link anyone was sent.
  if (payload?.kind === "checkout") return null;
  return { businessName: payload.businessName, email: row.email };
}

// ─── Making the business ─────────────────────────────────────────────────────

export type SignupBilling =
  | { status: "TRIALING"; trialEndsAt: Date }
  | { status: "ACTIVE"; stripeCustomerId: string | null; stripeSubscriptionId: string | null; seats: number | null }
  | { status: "LICENSED"; licensedUntil: Date | null; seats: number | null };

export interface SignupBusinessInput {
  businessName: string;
  ownerName: string;
  email: string;
  /** The password chosen at sign-up. Null (card first): the owner is emailed a link to set one. */
  passwordHash: string | null;
  plan: { id: string; modules: string[] } | null;
  billing: SignupBilling;
  via: "signup" | "signup-google" | "checkout" | "licence";
  /** The Terms the owner agreed to (§425); stored on them and on the business. */
  terms?: { version: string; acceptedAt: Date } | null;
}

/** The Terms a pending sign-up carried (§425), as createSignupBusiness takes them. */
export function termsFromPayload(p: { termsVersion?: string; termsAcceptedAt?: string }, now: Date): { version: string; acceptedAt: Date } | null {
  if (!p.termsVersion) return null;
  return { version: p.termsVersion, acceptedAt: p.termsAcceptedAt ? new Date(p.termsAcceptedAt) : now };
}

export interface SignupBusinessResult {
  workspaceId: string;
  slug: string;
  userId: string;
  email: string;
}

/**
 * THE way a public sign-up makes a business (§272, §422): the workspace (createBusinessWorkspace,
 * as Platform's Add business), its owner as Super Admin, an audit entry, and the welcome email.
 * With no password (card first), the first email's button is a link to set one. An address that
 * already has an account (someone made one while the buyer was in Checkout) joins as the owner
 * and is told to sign in, rather than the business they paid for being lost. Never Gitwork's
 * workspace: a new one is always made.
 */
export async function createSignupBusiness(input: SignupBusinessInput, now: Date = new Date()): Promise<SignupBusinessResult> {
  const b = input.billing;
  // Only a card-first buyer can arrive with an account already made (while they were in
  // Checkout); every other sign-up has just checked that the address is new.
  const cardFirst = input.via === "checkout";
  const terms = input.terms ? { termsAcceptedVersion: input.terms.version, termsAcceptedAt: input.terms.acceptedAt } : {};
  // The workspace and its owner are made in one transaction (§430). Made apart, an owner that
  // failed left an ownerless business behind, and the card-first path gave its claim back, so
  // Stripe's retry made a second one. Emails, templates and the audit entry wait for the commit.
  const { workspace, userId, existing, memberIds } = await prisma.$transaction(async (tx) => {
    const workspace = await createBusinessWorkspace(
      {
        name: input.businessName,
        baseSlug: businessSlug(input.businessName),
        modules: input.plan?.modules ?? null,
        billing:
          b.status === "TRIALING"
            ? { planId: input.plan?.id ?? null, trialEndsAt: b.trialEndsAt }
            : b.status === "ACTIVE"
              ? {
                  planId: input.plan?.id ?? null,
                  status: "ACTIVE",
                  stripeCustomerId: b.stripeCustomerId,
                  stripeSubscriptionId: b.stripeSubscriptionId,
                  billingSeats: b.seats,
                }
              : { planId: input.plan?.id ?? null, status: "LICENSED", licensedUntil: b.licensedUntil, billingSeats: b.seats },
      },
      { db: tx },
    );
    if (workspace.slug === HOME_WORKSPACE_SLUG) throw new Error("A sign-up can never be Gitwork's workspace.");

    const existing = cardFirst ? await tx.user.findUnique({ where: { email: input.email }, select: { id: true } }) : null;
    let userId: string;
    let memberIds: string[];
    if (existing) {
      const m = await tx.workspaceMember.create({
        data: { userId: existing.id, workspaceId: workspace.id, role: "SUPER_ADMIN", permissions: [] },
        select: { id: true },
      });
      memberIds = [m.id];
      userId = existing.id;
    } else {
      const user = await tx.user.create({
        data: {
          email: input.email,
          name: input.ownerName,
          passwordHash: input.passwordHash,
          ...terms,
          memberships: { create: { workspaceId: workspace.id, role: "SUPER_ADMIN", permissions: [] } },
        },
        select: { id: true, email: true, memberships: { select: { id: true } } },
      });
      memberIds = user.memberships.map((m) => m.id);
      userId = user.id;
    }
    // The business accepted the Terms through its owner (§425).
    if (input.terms) {
      await tx.workspace.update({
        where: { id: workspace.id },
        data: { termsAcceptedVersion: input.terms.version, termsAcceptedAt: input.terms.acceptedAt, termsAcceptedById: userId },
        select: { id: true },
      });
    }
    return { workspace, userId, existing, memberIds };
  });
  await seedNewBusinessTemplates(workspace);
  for (const id of memberIds) await recomputeMember(id).catch(() => undefined);
  await recordAuditEntry({
    workspaceId: workspace.id,
    actorId: userId,
    action: "platform.workspace.created",
    target: `workspace.${workspace.slug}`,
    after: {
      name: input.businessName,
      slug: workspace.slug,
      ownerEmail: input.email,
      modules: workspace.modules,
      via: input.via,
      planId: input.plan?.id ?? null,
      billingStatus: b.status,
    },
  });

  // What to do first (§274). Never throws, so a mail failure can't undo the business.
  if (!cardFirst) {
    await sendWelcomeEmail({ workspaceId: workspace.id, to: input.email, ownerName: input.ownerName, trialEndsAt: b.status === "TRIALING" ? b.trialEndsAt : null });
  } else {
    await emailCheckoutOwner(
      { workspaceId: workspace.id, userId, email: input.email, ownerName: input.ownerName, hasAccount: !!existing, businessName: input.businessName },
      now,
    );
  }
  return { workspaceId: workspace.id, slug: workspace.slug, userId, email: input.email };
}

/** The card-first owner's first email: a link to set their password, or to sign in. Never throws. */
async function emailCheckoutOwner(
  input: { workspaceId: string; userId: string; email: string; ownerName: string; hasAccount: boolean; businessName: string },
  now: Date,
): Promise<void> {
  try {
    const first = input.ownerName.split(/\s+/)[0] || "there";
    const link = input.hasAccount ? `${appUrl()}/login` : await issueSetPasswordLink(input.userId, now);
    const action = input.hasAccount ? "Sign in to Foundry" : "Set your password";
    const note = input.hasAccount
      ? "This email already had a Foundry account, so sign in with it as usual. You'll find the new business in the workspace switcher."
      : 'The link works once, for 72 hours. If it runs out, use "Forgot your password?" on the sign-in page.';
    const sent = await sendWorkspaceEmail({
      workspaceId: input.workspaceId,
      to: input.email,
      subject: `${input.businessName} is ready on Foundry`,
      text: `Hi ${first},\n\nThanks for buying Foundry. ${input.businessName} is ready.\n\n${note}\n\n${action}: ${link}\n\nYou can change your plan, update your card or cancel any time in Settings → Billing.`,
      html: `<p>Hi ${escapeHtml(first)},</p><p>Thanks for buying Foundry. ${escapeHtml(input.businessName)} is ready.</p><p>${escapeHtml(note)}</p><p><a href="${escapeHtml(link)}">${action}</a></p><p>You can change your plan, update your card or cancel any time in Settings → Billing.</p>`,
    });
    if (!sent.ok) console.error("[signup] checkout owner email not sent:", sent.error);
  } catch (error) {
    console.error("[signup] checkout owner email failed:", error);
  }
}

export type CompleteSignupResult = { ok: true; email: string; workspaceId: string } | { ok: false; status: number; error: string };

const withoutCode = (message: string) => `${message} Sign up again without it, or with another code.`;

/** Step 2: confirm the password, then make the business, its owner and their membership. */
export async function completeSignup(token: string, password: string, now: Date = new Date()): Promise<CompleteSignupResult> {
  const invalid: CompleteSignupResult = { ok: false, status: 400, error: "This link has expired or has already been used. Sign up again." };
  const row = await findPending(token);
  if (!row) return invalid;
  const payload = row.payload as unknown as SignupPayload & { kind?: string };
  if (payload?.kind === "checkout") return invalid;
  if (!payload?.passwordHash || !(await bcrypt.compare(password, payload.passwordHash))) {
    return { ok: false, status: 400, error: "That isn't the password you chose when you signed up." };
  }
  // A licence is checked again before the link is used up: it may have run out since step 1.
  let licence: Awaited<ReturnType<typeof checkLicenceHash>> | null = null;
  if (payload.licenceCodeHash) {
    try {
      licence = await checkLicenceHash(payload.licenceCodeHash, now);
    } catch (error) {
      if (error instanceof LicenceRedeemError) return { ok: false, status: 400, error: withoutCode(error.message) };
      throw error;
    }
  }
  // Claim the link first, so two submissions can't both make a business.
  const claimed = await prisma.signupVerification.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count !== 1) return invalid;
  if (await prisma.user.findUnique({ where: { email: row.email }, select: { id: true } })) {
    return { ok: false, status: 409, error: "That email already has a Foundry account. Sign in instead." };
  }
  // The workspace and its owner are made in one transaction (§430), so a throw means neither
  // exists. Give the link back, so trying again works (§467).
  const make = async (input: SignupBusinessInput) => {
    try {
      return await createSignupBusiness(input, now);
    } catch (error) {
      await prisma.signupVerification.updateMany({ where: { id: row.id }, data: { usedAt: null } });
      throw error;
    }
  };

  if (licence) {
    try {
      await reserveRedemption(licence.code.id, now);
    } catch (error) {
      if (error instanceof LicenceRedeemError) return { ok: false, status: 400, error: withoutCode(error.message) };
      throw error;
    }
    try {
      const data = licensedWorkspaceData(licence.code, licence.plan, { billingStatus: "TRIALING", licensedUntil: null }, now);
      const made = await make(
        {
          businessName: payload.businessName,
          ownerName: payload.ownerName,
          email: row.email,
          passwordHash: payload.passwordHash,
          plan: licence.plan,
          billing: { status: "LICENSED", licensedUntil: data.licensedUntil, seats: data.billingSeats },
          via: "licence",
          terms: termsFromPayload(payload, now),
        },
      );
      await recordRedemption({
        codeId: licence.code.id,
        codePrefix: licence.code.codePrefix,
        workspaceId: made.workspaceId,
        workspaceSlug: made.slug,
        userId: made.userId,
        planName: licence.plan.name,
        licensedUntil: data.licensedUntil,
        via: "signup",
      });
      return { ok: true, email: made.email, workspaceId: made.workspaceId };
    } catch (error) {
      await releaseRedemption(licence.code.id);
      throw error;
    }
  }

  const chosen = payload.planId ? await getLivePlan(payload.planId) : null;
  const plan = chosen && chosen.public ? chosen : await getDefaultPlan();
  const trialEndsAt = trialEndFrom(now, plan?.trialDays ?? DEFAULT_TRIAL_DAYS);
  const made = await make(
    {
      businessName: payload.businessName,
      ownerName: payload.ownerName,
      email: row.email,
      passwordHash: payload.passwordHash,
      plan: plan ? { id: plan.id, modules: plan.modules } : null,
      billing: { status: "TRIALING", trialEndsAt },
      via: "signup",
      terms: termsFromPayload(payload, now),
    },
  );
  return { ok: true, email: made.email, workspaceId: made.workspaceId };
}

// ─── Card first (§422) ───────────────────────────────────────────────────────

export interface CheckoutSignupRequest {
  planId: string;
  businessName: string;
  name: string;
  email: string;
  seats?: number | null;
  /** "I agree to the Terms and have read the Privacy notice" (§425). Required. */
  acceptTerms?: boolean;
}

export type CreateSignupSession = (args: { pendingId: string; priceId: string; quantity: number; trialDays: number; email: string }) => Promise<{ id: string; url: string }>;

/**
 * Start a card-first sign-up: check the details, hold them in a pending row, and open Stripe
 * Checkout for the plan. An address that already has an account is refused here, before anyone
 * pays (the price of saying so is that this form tells you an address has an account; it is
 * rate-limited and behind Turnstile like the rest of the sign-up). `createSession` is Stripe's
 * call, passed in so tests don't reach Stripe.
 */
export async function startSignupCheckout(input: CheckoutSignupRequest, createSession: CreateSignupSession, now: Date = new Date()): Promise<{ url: string }> {
  const checked = checkSignupDetails(input);
  if (input.acceptTerms !== true) throw new SignupError("Tick the box to agree to the Terms and confirm you have read the Privacy notice.");
  const plan = await getLivePlan(input.planId);
  if (!plan || !plan.public || !plan.requiresCard || !plan.stripePriceId) {
    throw new SignupError("That plan can't be bought online. Choose another on the pricing page.");
  }
  let seats: number;
  try {
    seats = checkoutSeats(input.seats ?? 1, plan);
  } catch (error) {
    if (error instanceof CheckoutInputError) throw new SignupError(error.message);
    throw error;
  }
  if (await prisma.user.findUnique({ where: { email: checked.email }, select: { id: true } })) {
    throw Object.assign(new SignupError("That email already has a Foundry account. Sign in, then choose a plan in Settings → Billing."), { status: 409 });
  }
  const payload: CheckoutPayload = {
    kind: "checkout",
    businessName: checked.businessName,
    ownerName: checked.ownerName,
    planId: plan.id,
    seats,
    termsVersion: TERMS_VERSION,
    termsAcceptedAt: now.toISOString(),
  };
  const row = await prisma.signupVerification.create({
    data: {
      email: checked.email,
      // Replaced with the hash of Stripe's session id once there is one, which is how the welcome
      // page finds this row. Until then, a hash nobody holds.
      tokenHash: hashToken(randomBytes(32).toString("base64url")),
      payload: payload as unknown as object,
      expiresAt: new Date(now.getTime() + CHECKOUT_PENDING_TTL_MS),
    },
    select: { id: true },
  });
  const session = await createSession({ pendingId: row.id, priceId: plan.stripePriceId, quantity: seats, trialDays: plan.trialDays, email: checked.email });
  await prisma.signupVerification.update({ where: { id: row.id }, data: { tokenHash: hashToken(session.id) } });
  return { url: session.url };
}

/** The welcome page's poll: has the business bought with this Checkout session been made yet? */
export async function checkoutSignupStatus(sessionId: string): Promise<{ status: "ready" | "pending" | "unknown" }> {
  if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(sessionId)) return { status: "unknown" };
  const row = await prisma.signupVerification.findFirst({ where: { tokenHash: hashToken(sessionId) }, select: { payload: true } });
  if (!row) return { status: "unknown" };
  const payload = row.payload as unknown as CheckoutPayload;
  if (payload?.kind !== "checkout") return { status: "unknown" };
  return { status: payload.workspaceId ? "ready" : "pending" };
}
