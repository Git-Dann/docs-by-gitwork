import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthCard, AuthError } from "@/components/auth/auth-card";
import { billingConfigured, signupEnabled } from "@/server/billing/config";
import { getLivePlan } from "@/server/billing/plans";
import { googleSignupAvailable } from "@/server/billing/signup-google";
import { planPriceText, signupRouteFor } from "@/lib/pricing-rules";
import { SignupForm } from "./signup-form";
import { CheckoutSignupForm } from "./checkout-form";
import { EssentialCookiesNote, LegalFooterLinks } from "@/components/legal/legal-footer-links";
import { GoogleSignup } from "./google-signup";

export const metadata: Metadata = { title: "Start Foundry", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * The public sign-up (CLAUDE.md §272, §422). Hidden (404) unless SIGNUP_ENABLED=1 and Stripe is
 * set up (docs/setup/stripe.md §5).
 *
 * `?plan=<id>` is a plan chosen on /pricing. A public plan that asks for a card goes through
 * Stripe Checkout (CheckoutSignupForm); any other, or none, is the no-card trial of §272, which
 * also takes a licence code (`?licence=1` opens that field). "Continue with Google" (§424) is
 * offered for the plain trial only, and only when the business Google client is set up too.
 */
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ plan?: string; licence?: string; google_error?: string }> }) {
  if (!signupEnabled()) notFound();
  const { plan: planParam, licence, google_error: googleError } = await searchParams;
  const chosen = planParam ? await getLivePlan(planParam) : null;
  const plan = chosen?.public ? chosen : null;
  const route = licence ? "trial" : signupRouteFor(plan, billingConfigured());
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null;
  const price = plan ? planPriceText(plan) : null;
  const planLine = plan ? `${plan.name}${price ? `: ${price.headline}${price.unit ? ` ${price.unit}` : ""}` : ""}` : null;
  // Google makes a trial on the default plan, so it isn't offered for a chosen plan or a licence.
  const withGoogle = route === "trial" && !licence && !plan && googleSignupAvailable();

  return (
    <AuthCard
      title={route === "checkout" ? `Buy Foundry` : licence ? "Start with a licence code" : "Start a free trial"}
      subtitle={
        route === "checkout"
          ? planLine
          : licence
            ? "Enter your licence code below. No card needed."
            : `${planLine ? `${planLine}. ` : "Foundry for your business. "}No card needed for the trial.`
      }
    >
      {googleError ? (
        <div className="mb-4">
          <AuthError>{googleError.slice(0, 200)}</AuthError>
        </div>
      ) : null}
      {route === "checkout" && plan ? (
        <CheckoutSignupForm
          turnstileSiteKey={turnstileSiteKey}
          plan={{ id: plan.id, name: plan.name, perSeat: plan.priceModel === "PER_SEAT", seatLimit: plan.seatLimit, trialDays: plan.trialDays }}
        />
      ) : (
        <>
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
          <SignupForm turnstileSiteKey={turnstileSiteKey} planId={plan?.id ?? null} showLicence={!!licence} />
        </>
      )}
      <p className="mt-4 text-center text-xs text-[var(--text-4)]">
        Already have an account?{" "}
        <Link href="/login" className="hover:text-[var(--text-2)]">
          Sign in
        </Link>
        {" · "}
        <Link href="/pricing" className="hover:text-[var(--text-2)]">
          See plans
        </Link>
      </p>
      <div className="mt-5 space-y-1.5 border-t border-[var(--border-1)] pt-4 text-center">
        <LegalFooterLinks />
        <EssentialCookiesNote />
      </div>
    </AuthCard>
  );
}
