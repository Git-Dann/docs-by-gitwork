import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthCard, AuthError } from "@/components/auth/auth-card";
import { signupEnabled } from "@/server/billing/config";
import { googleSignupAvailable } from "@/server/billing/signup-google";
import { SignupForm } from "./signup-form";
import { EssentialCookiesNote, LegalFooterLinks } from "@/components/legal/legal-footer-links";
import { GoogleSignup } from "./google-signup";

export const metadata: Metadata = { title: "Start a free trial", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * The public sign-up (CLAUDE.md §272): a business starts a 14-day free trial, no card. Hidden
 * (404) unless SIGNUP_ENABLED=1 and Stripe is set up (docs/setup/stripe.md §5). "Continue with
 * Google" (§424) shows only when the business Google client is set up too.
 */
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ google_error?: string }> }) {
  if (!signupEnabled()) notFound();
  const { google_error: googleError } = await searchParams;
  const withGoogle = googleSignupAvailable();
  return (
    <AuthCard title="Start a free trial" subtitle="Foundry for your business. No card needed for the trial.">
      {googleError ? (
        <div className="mb-4">
          <AuthError>{googleError.slice(0, 200)}</AuthError>
        </div>
      ) : null}
      {withGoogle ? (
        <>
          <GoogleSignup />
          <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-4)]" aria-hidden>
            <span className="h-px flex-1 bg-[var(--border-2)]" />
            or with email
            <span className="h-px flex-1 bg-[var(--border-2)]" />
          </div>
        </>
      ) : null}
      <SignupForm turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null} />
      <p className="mt-4 text-center text-xs text-[var(--text-4)]">
        Already have an account?{" "}
        <Link href="/login" className="hover:text-[var(--text-2)]">
          Sign in
        </Link>
      </p>
      <div className="mt-5 space-y-1.5 border-t border-[var(--border-1)] pt-4 text-center">
        <LegalFooterLinks />
        <EssentialCookiesNote />
      </div>
    </AuthCard>
  );
}
