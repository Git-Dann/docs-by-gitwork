"use server";

import { signIn } from "@/auth";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { businessGoogleConfigured } from "@/server/auth/business-google";
import { signupEnabled } from "@/server/billing/config";

// Server-side sign-in (Auth.js v5 recommended pattern). The client-side
// `signIn` from next-auth/react hits the GET /api/auth/signin/google route
// handler, which throws a Configuration error on next-auth 5.0.0-beta.31.
// Driving it from a server action avoids that broken path entirely.
export async function signInWithGoogle(formData: FormData) {
  const callbackUrl = safeRedirectPath(formData.get("callbackUrl")); // §430: a path on this site only
  await signIn("google", { redirectTo: callbackUrl });
}

/**
 * Guest sign-in. Same server-action route as Google for the same reason.
 *
 * Returns a single generic message for every failure — the provider deliberately
 * cannot tell "no such account" from "wrong password" from "that account is not a
 * guest", and surfacing which it was here would hand back the enumeration oracle
 * the provider was written to avoid.
 */
export async function signInWithPassword(
  _prev: { error: string } | null,
  formData: FormData,
): Promise<{ error: string } | null> {
  const callbackUrl = safeRedirectPath(formData.get("callbackUrl")); // §430: a path on this site only
  try {
    await signIn("guest-password", {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      redirectTo: callbackUrl,
    });
    return null;
  } catch (error) {
    // `signIn` throws a redirect on SUCCESS, which Next must be allowed to handle.
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error;
    if (typeof error === "object" && error !== null && "digest" in error) {
      const digest = (error as { digest?: unknown }).digest;
      if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) throw error;
    }
    return { error: "That email and password didn't match an account." };
  }
}

/** Whether "Google (your business)" is switched on (AUTH_GOOGLE_BUSINESS_*). */
export async function businessGoogleAvailable(): Promise<boolean> {
  return businessGoogleConfigured();
}

/** Google sign-in for people at other businesses (src/server/auth/business-google.ts). */
export async function signInWithBusinessGoogle(formData: FormData) {
  const callbackUrl = safeRedirectPath(formData.get("callbackUrl")); // §430: a path on this site only
  await signIn("google-business", { redirectTo: callbackUrl });
}

/** Whether the public sign-up is live (SIGNUP_ENABLED=1 and Stripe set up, §272). */
export async function signupAvailable(): Promise<boolean> {
  return signupEnabled();
}
