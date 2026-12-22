import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { signupEnabled } from "@/server/billing/config";
import { SignupForm } from "./signup-form";
import { EssentialCookiesNote, LegalFooterLinks } from "@/components/legal/legal-footer-links";

export const metadata: Metadata = { title: "Start a free trial", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * The public sign-up (CLAUDE.md §272): a business starts a 14-day free trial, no card. Hidden
 * (404) unless SIGNUP_ENABLED=1 and Stripe is set up (docs/setup/stripe.md §5).
 */
export default function SignupPage() {
  if (!signupEnabled()) notFound();
  return (
    <AuthCard title="Start a free trial" subtitle="Foundry for your business. No card needed for the trial.">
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
