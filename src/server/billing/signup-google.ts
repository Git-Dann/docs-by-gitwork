/**
 * Sign up with Google (CLAUDE.md §424): a business starts its trial with the owner's Google
 * account instead of an emailed link. Google saying the address is verified replaces the email
 * step; the owner then signs in with the business Google client, as any business person can.
 *
 * It is its own OAuth round trip, beside NextAuth, on purpose: NextAuth's `google-business`
 * sign-in admits only people who already belong somewhere, and teaching its callbacks to make a
 * business would put Gitwork's sign-in one branch away from it. Nothing in src/auth.ts changes.
 *
 * The round trip, like Connect Google (§273):
 * - `state` is random, stored only as a SHA-256 hash (an `OAuthConnectState` row with provider
 *   "signup-google" and no workspace or user yet), lives 15 minutes and is spent on first use;
 * - the browser that started it holds the state in an httpOnly cookie scoped to the callback,
 *   and a callback whose state doesn't match its cookie makes nothing (login CSRF);
 * - a `nonce` is sent to Google and must come back inside the ID token, which must be for our
 *   client, from Google, unexpired, with `email_verified`;
 * - an address that already has an account makes nothing: "You already have an account".
 *
 * It asks for sign-in plus calendar.readonly and drive.file, the scopes Connect Google asks for
 * on every server (tier 1), so the owner's Google is connected from the start.
 */

import { prisma } from "@/lib/prisma";
import { tidyPersonName } from "@/lib/person-name";
import { GITWORK_EMAIL_DOMAIN, emailDomain } from "@/lib/email-domains";
import { hashToken, looksLikeToken, newToken } from "@/server/integrations/tokens";
import { OAUTH_STATE_MINUTES, appBase } from "@/server/connections/oauth-state";
import { GOOGLE_TIER1_SCOPES, businessGoogleClientConfigured, saveBusinessGoogle } from "@/server/google-business-oauth";
import { signupEnabled } from "@/server/billing/config";
import { SignupError, checkSignupIdentity, createSignupBusiness, termsFromPayload } from "@/server/billing/signup";
import { getDefaultPlan } from "@/server/billing/plans";
import { trialEndFrom, DEFAULT_TRIAL_DAYS } from "@/lib/billing-rules";
import { TERMS_VERSION } from "@/lib/legal";

export const SIGNUP_GOOGLE_PROVIDER = "signup-google";
export const SIGNUP_GOOGLE_COOKIE = { name: "foundry_signup_google", path: "/api/signup/google/callback" } as const;

/** Shown on /signup only when the sign-up is live and the business Google client is set up. */
export function googleSignupAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return signupEnabled(env) && businessGoogleClientConfigured(env);
}

export function signupGoogleRedirectUri(): string {
  return `${appBase()}/api/signup/google/callback`;
}

/** The business name is all the form asks; the owner's name and email come from Google. */
export function checkSignupBusinessName(businessName: string): string {
  // checkSignupIdentity checks a whole sign-up; the owner's part is filled in after Google.
  return checkSignupIdentity({ businessName, name: "Owner", email: "owner@example.invalid" }).businessName;
}

export async function startGoogleSignup(input: {
  businessName: string;
  /** "I agree to the Terms and have read the Privacy notice" (§425). Required. */
  acceptTerms?: boolean;
  now?: Date;
}): Promise<{ state: string; url: string }> {
  const businessName = checkSignupBusinessName(input.businessName);
  if (input.acceptTerms !== true) throw new SignupError("Tick the box to agree to the Terms and confirm you have read the Privacy notice.");
  const now = input.now ?? new Date();
  const state = newToken();
  const nonce = newToken();
  await prisma.oAuthConnectState.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => undefined);
  await prisma.oAuthConnectState.create({
    data: {
      stateHash: hashToken(state),
      provider: SIGNUP_GOOGLE_PROVIDER,
      // Nobody and nothing exists yet: the business is made at the callback.
      workspaceId: "",
      userId: "",
      payload: { businessName, nonce, termsVersion: TERMS_VERSION, termsAcceptedAt: now.toISOString() },
      expiresAt: new Date(now.getTime() + OAUTH_STATE_MINUTES * 60_000),
    },
  });
  const params = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_BUSINESS_ID?.trim() ?? "",
    redirect_uri: signupGoogleRedirectUri(),
    response_type: "code",
    scope: GOOGLE_TIER1_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    nonce,
  });
  return { state, url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
}

export interface GoogleIdClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
}

/** The claims of an ID token Google handed us directly over TLS (so no signature check is needed). */
export function decodeIdToken(idToken: string | undefined): GoogleIdClaims | null {
  if (!idToken) return null;
  try {
    return JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as GoogleIdClaims;
  } catch {
    return null;
  }
}

/** Pure: the verified email and name, or a SignupError. Exported for tests. */
export function checkIdClaims(
  claims: GoogleIdClaims | null,
  expect: { clientId: string; nonce: string; now: Date },
): { email: string; name: string | null } {
  const refuse = () => new SignupError("Google didn't confirm who you are. Please try again.");
  if (!claims) throw refuse();
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") throw refuse();
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!expect.clientId || !aud.includes(expect.clientId)) throw refuse();
  if (typeof claims.exp !== "number" || claims.exp * 1000 < expect.now.getTime()) throw refuse();
  if (!claims.nonce || claims.nonce !== expect.nonce) throw refuse();
  const email = claims.email?.trim().toLowerCase();
  if (!email) throw refuse();
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    throw new SignupError("Google hasn't verified that email address, so sign up with email instead.");
  }
  if (emailDomain(email) === GITWORK_EMAIL_DOMAIN) throw new SignupError("Gitwork people sign in with Google on the sign-in page.");
  return { email, name: tidyPersonName(claims.name) ?? null };
}

export type GoogleSignupOutcome =
  | { kind: "created"; email: string; workspaceId: string }
  | { kind: "exists"; email: string };

/**
 * The callback. Throws SignupError (with words fit to show) for anything that must stop it; an
 * address with an account already returns `exists` and makes nothing.
 */
export async function finishGoogleSignup(
  input: { state: string | null; cookie: string | null; code: string | null; now?: Date },
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleSignupOutcome> {
  const now = input.now ?? new Date();
  const restart = new SignupError("That sign-up didn't start in this browser, or it took longer than 15 minutes. Please start again.");
  const { state, cookie } = input;
  if (!state || !cookie || state !== cookie || !looksLikeToken(state)) throw restart;
  const row = await prisma.oAuthConnectState.findFirst({ where: { stateHash: hashToken(state), provider: SIGNUP_GOOGLE_PROVIDER } });
  if (!row) throw restart;
  // One use, whatever happens next. Only the callback that actually deletes the row goes on
  // (§430): two arriving together both found it, and both made a business.
  const spent = await prisma.oAuthConnectState.deleteMany({ where: { id: row.id } });
  if (spent.count !== 1) throw restart;
  if (row.expiresAt < now) throw restart;
  const payload = (row.payload ?? {}) as { businessName?: string; nonce?: string; termsVersion?: string; termsAcceptedAt?: string };
  if (!payload.businessName || !payload.nonce) throw restart;
  if (!input.code) throw new SignupError("Google's reply was missing its code. Please start again.");

  const clientId = process.env.AUTH_GOOGLE_BUSINESS_ID?.trim() ?? "";
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: clientId,
      client_secret: process.env.AUTH_GOOGLE_BUSINESS_SECRET?.trim() ?? "",
      redirect_uri: signupGoogleRedirectUri(),
      grant_type: "authorization_code",
    }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string; refresh_token?: string; scope?: string };
  if (!res.ok || !body.id_token) throw new SignupError("Google didn't finish the sign-in. Please try again.");
  const who = checkIdClaims(decodeIdToken(body.id_token), { clientId, nonce: payload.nonce, now });

  if (await prisma.user.findUnique({ where: { email: who.email }, select: { id: true } })) {
    return { kind: "exists", email: who.email };
  }
  const ownerName = who.name ?? who.email.split("@")[0];
  checkSignupIdentity({ businessName: payload.businessName, name: ownerName, email: who.email });
  const plan = await getDefaultPlan();
  const made = await createSignupBusiness(
    {
      email: who.email,
      ownerName,
      businessName: payload.businessName,
      passwordHash: null,
      plan: plan ? { id: plan.id, modules: plan.modules } : null,
      billing: { status: "TRIALING", trialEndsAt: trialEndFrom(now, plan?.trialDays ?? DEFAULT_TRIAL_DAYS) },
      via: "signup-google",
      terms: termsFromPayload(payload, now),
    },
    now,
  );
  // Their Google is connected from the start (calendar, Drive copies), as Connect Google would.
  if (body.refresh_token) {
    await saveBusinessGoogle(made.userId, {
      refreshToken: body.refresh_token,
      scopes: (body.scope ?? "").split(/\s+/).filter(Boolean),
      email: who.email,
    }).catch((error: unknown) => console.error("[signup-google] google not saved:", (error as Error).message));
  }
  return { kind: "created", email: made.email, workspaceId: made.workspaceId };
}
