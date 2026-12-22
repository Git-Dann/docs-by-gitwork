"use server";

import { signIn } from "@/auth";

/**
 * The last step of Sign up with Google (§424): the business exists and its owner is a member, so
 * the ordinary business Google sign-in (`google-business` in src/auth.ts) lets them in, and they
 * land on the welcome page. `login_hint` picks the account they just used.
 */
export async function signInNewGoogleOwner(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  await signIn("google-business", { redirectTo: "/app/welcome" }, email ? { login_hint: email } : undefined);
}
