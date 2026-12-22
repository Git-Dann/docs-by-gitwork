import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { CheckIcon } from "@heroicons/react/24/outline";
import { listPublicPlans } from "@/server/billing/plans";
import { signupEnabled } from "@/server/billing/config";
import { AUTO_RENEW_NOTE, PRICING_FAQ, SALES_EMAIL, planPriceText } from "@/lib/pricing-rules";
import { companyDisclosureLine } from "@/lib/gitwork";
import { cn } from "@/lib/format";

/**
 * /pricing (CLAUDE.md §422): the plans anyone can buy, side by side, and the way in. Public, no
 * auth, indexable, in the sitemap. Reads the public, live plans (Platform → Plans), so it renders
 * on request rather than at build time, when there is no database.
 *
 * Each plan's button goes to /signup?plan=<id>, which takes a card first (Stripe Checkout) or the
 * no-card trial, as the plan says. While the sign-up is off (SIGNUP_ENABLED, Stripe), or when no
 * plan is public, the page says to talk to us instead of offering a button that leads nowhere.
 *
 * The auto-renewal line sits under every button on purpose: California's auto-renewal law wants
 * the terms next to the button, not in a footer.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Pricing · Foundry" },
  description: "Foundry's plans and prices. Pay monthly by card, cancel any time online.",
  alternates: { canonical: "https://foundry.gitwork.co.uk/pricing" },
  robots: { index: true, follow: true },
};

export default async function PricingPage() {
  const [plans, canSignUp] = await Promise.all([listPublicPlans().catch(() => []), Promise.resolve(signupEnabled())]);
  const cols = plans.length >= 3 ? "lg:grid-cols-3" : plans.length === 2 ? "sm:grid-cols-2" : "";

  return (
    <div className="min-h-screen bg-[var(--surface-1)] text-[var(--text-1)]">
      <header className="mx-auto flex w-full max-w-[1120px] items-center justify-between gap-4 px-4 py-5 sm:px-8">
        <Link href="/pricing" aria-label="Foundry pricing">
          <Image src="/foundry-logo.svg" alt="Foundry" width={112} height={34} priority />
        </Link>
        <Link href="/login" className="text-sm text-[var(--text-3)] hover:text-[var(--text-1)]">
          Sign in
        </Link>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-8">
        <section className="pt-6 pb-10 sm:pt-10">
          <p className="font-mono text-[10px] uppercase tracking-[1.2px] text-[var(--text-4)]">01 {"//"} Pricing</p>
          <h1 className="mt-3 text-[36px] leading-[1.1] tracking-[-0.5px] sm:text-[44px]" style={{ fontFamily: "var(--font-display)" }}>
            Plans for your business
          </h1>
          <p className="mt-3 max-w-[560px] text-[15px] leading-relaxed text-[var(--text-3)]">
            Pay monthly by card. Change plan or cancel any time, online, in Settings → Billing.
          </p>
        </section>

        {plans.length === 0 ? (
          <section className="widget-card">
            <div className="widget-body space-y-2">
              <h2 className="text-lg font-semibold">Talk to us</h2>
              <p className="text-sm text-[var(--text-3)]">
                Foundry isn&rsquo;t on sale online yet. Email{" "}
                <a className="text-[var(--brand-700)] underline-offset-2 hover:underline" href={`mailto:${SALES_EMAIL}`}>
                  {SALES_EMAIL}
                </a>{" "}
                and we&rsquo;ll set your business up.
              </p>
            </div>
          </section>
        ) : (
          <ul className={cn("grid grid-cols-1 gap-3", cols)} aria-label="Plans">
            {plans.map((p) => {
              const price = planPriceText(p);
              return (
                <li
                  key={p.id}
                  className={cn(
                    "flex min-w-0 flex-col rounded-[10px] border bg-[var(--surface-0)] p-6",
                    p.highlight ? "border-[var(--brand-600)]" : "border-[var(--border-2)]",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold">{p.name}</h2>
                    {p.highlight ? (
                      <span className="rounded-[4px] bg-[var(--surface-brand)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.8px] text-[var(--brand-700)]">
                        Recommended
                      </span>
                    ) : null}
                  </div>
                  {p.description ? <p className="mt-2 text-sm leading-relaxed text-[var(--text-3)]">{p.description}</p> : null}
                  <p className="mt-5">
                    {price ? (
                      <>
                        <span className="text-[40px] leading-none tracking-[-1px]" style={{ fontFamily: "var(--font-display)" }}>
                          {price.headline}
                        </span>
                        {price.unit ? <span className="ml-2 text-sm text-[var(--text-3)]">{price.unit}</span> : null}
                      </>
                    ) : (
                      <span className="text-sm text-[var(--text-3)]">Ask us for a price</span>
                    )}
                  </p>
                  <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.6px] text-[var(--text-4)]">
                    {p.trialDays > 0 ? `${p.trialDays}-day free trial` : "No trial"}
                    {p.seatLimit ? ` · up to ${p.seatLimit} ${p.seatLimit === 1 ? "person" : "people"}` : ""}
                  </p>
                  <div className="mt-5">
                    {canSignUp ? (
                      <Link
                        href={`/signup?plan=${encodeURIComponent(p.id)}`}
                        className={cn("app-button app-button-md w-full justify-center", p.highlight ? "app-button-primary" : "app-button-secondary")}
                      >
                        Start
                      </Link>
                    ) : (
                      <a href={`mailto:${SALES_EMAIL}?subject=${encodeURIComponent(`Foundry: ${p.name}`)}`} className="app-button app-button-secondary app-button-md w-full justify-center">
                        Talk to us
                      </a>
                    )}
                    {canSignUp && (p.requiresCard || p.trialDays === 0) ? (
                      <p className="mt-2 text-[12px] leading-snug text-[var(--text-3)]">{AUTO_RENEW_NOTE}</p>
                    ) : canSignUp ? (
                      <p className="mt-2 text-[12px] leading-snug text-[var(--text-3)]">No card needed for the trial.</p>
                    ) : null}
                  </div>
                  {p.features.length ? (
                    <ul className="mt-6 space-y-2 border-t border-[var(--border-3)] pt-5">
                      {p.features.map((f) => (
                        <li key={f} className="flex items-start gap-2 text-sm text-[var(--text-2)]">
                          <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-600)]" aria-hidden />
                          <span className="min-w-0">{f}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        <section className="mt-16" aria-labelledby="faq">
          <p className="font-mono text-[10px] uppercase tracking-[1.2px] text-[var(--text-4)]">02 {"//"} Questions</p>
          <h2 id="faq" className="mt-3 text-[28px] leading-tight" style={{ fontFamily: "var(--font-display)" }}>
            Questions
          </h2>
          <div className="mt-5 divide-y divide-[var(--border-3)] rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
            {PRICING_FAQ.map((item) => (
              <details key={item.q} className="group px-5 py-4">
                <summary className="cursor-pointer list-none text-[15px] font-medium marker:hidden">{item.q}</summary>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-3)]">{item.a}</p>
              </details>
            ))}
          </div>
          <p className="mt-5 text-sm text-[var(--text-3)]">
            Anything else? Email{" "}
            <a className="text-[var(--brand-700)] underline-offset-2 hover:underline" href={`mailto:${SALES_EMAIL}`}>
              {SALES_EMAIL}
            </a>
            .
          </p>
        </section>
      </main>

      <footer className="border-t border-[var(--border-3)]">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-2 px-4 py-6 text-[12px] text-[var(--text-4)] sm:px-8">
          <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1">
            <Link href="/terms" className="hover:text-[var(--text-2)]">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-[var(--text-2)]">
              Privacy
            </Link>
            <Link href="/cookies" className="hover:text-[var(--text-2)]">
              Cookies
            </Link>
          </nav>
          <p>© {new Date().getFullYear()} {companyDisclosureLine()}</p>
        </div>
      </footer>
    </div>
  );
}
