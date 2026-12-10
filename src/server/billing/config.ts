/**
 * Is billing on? (CLAUDE.md §272, docs/setup/stripe.md §5.) Both Stripe secrets must be set.
 * While it is off, trials are still tracked but nothing asks anyone to pay, nothing is made
 * read-only, and the public sign-up stays hidden.
 */

export function billingConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.STRIPE_SECRET_KEY?.trim() && !!env.STRIPE_WEBHOOK_SECRET?.trim();
}

/** The public sign-up is live only with SIGNUP_ENABLED=1 and billing set up. */
export function signupEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.SIGNUP_ENABLED?.trim() === "1" && billingConfigured(env);
}
