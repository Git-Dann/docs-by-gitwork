"use client";

import { useState } from "react";
import Link from "next/link";
import { AuthError, AuthField, authButtonClass } from "@/components/auth/auth-card";
import { TurnstileBox } from "@/components/pulse/turnstile-box";
import { AUTO_RENEW_NOTE } from "@/lib/pricing-rules";
import { legalPath } from "@/lib/legal";

/**
 * Buying Foundry by card (§422): the business, the owner and, on a per-person plan, the seats.
 * Posts to /api/signup/checkout and goes to Stripe Checkout. Nothing is made until Stripe says it
 * was paid for; the owner then gets an email to set their password.
 */
export function CheckoutSignupForm({
  turnstileSiteKey,
  plan,
}: {
  turnstileSiteKey: string | null;
  plan: { id: string; name: string; perSeat: boolean; seatLimit: number | null; trialDays: number };
}) {
  const [businessName, setBusinessName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [seats, setSeats] = useState("1");
  const [website, setWebsite] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const maxSeats = plan.seatLimit ?? 500;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const seatCount = plan.perSeat ? Number(seats) : 1;
    if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > maxSeats) return setError(`Choose 1 to ${maxSeats} seats.`);
    if (!acceptTerms) return setError("Tick the box to agree to the Terms and confirm you have read the Privacy notice.");
    if (turnstileSiteKey && !turnstileToken) return setError("Wait a moment for the check that you're human, then try again.");
    setLoading(true);
    try {
      const res = await fetch("/api/signup/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: plan.id, businessName, name, email, seats: seatCount, acceptTerms, website, turnstileToken: turnstileToken ?? undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string };
      if (!res.ok || !data.url) {
        setError(data.error ?? "Something went wrong. Try again.");
        setLoading(false);
        return;
      }
      window.location.assign(data.url);
    } catch {
      setError("Network error. Try again.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <AuthField label="Business name">
        <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} required maxLength={80} autoComplete="organization" className="app-input w-full text-base sm:text-sm" />
      </AuthField>
      <AuthField label="Your name">
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="name" className="app-input w-full text-base sm:text-sm" />
      </AuthField>
      <AuthField label="Work email">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" className="app-input w-full text-base sm:text-sm" />
      </AuthField>
      {plan.perSeat ? (
        <AuthField label="People">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={maxSeats}
            value={seats}
            onChange={(e) => setSeats(e.target.value)}
            required
            className="app-input w-full text-base sm:text-sm"
          />
        </AuthField>
      ) : null}
      <div aria-hidden className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      {/* Required (§425): the buyer agrees for the business, and the version is stored on both. */}
      <label className="flex items-start gap-2.5 text-sm text-[var(--text-2)]">
        <input
          type="checkbox"
          required
          checked={acceptTerms}
          onChange={(e) => setAcceptTerms(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-700)]"
        />
        <span>
          I agree to the{" "}
          <a href={legalPath("terms-of-service")} target="_blank" rel="noopener" className="underline underline-offset-2">
            Terms
          </a>{" "}
          and have read the{" "}
          <a href={legalPath("privacy-notice")} target="_blank" rel="noopener" className="underline underline-offset-2">
            Privacy notice
          </a>
          .
        </span>
      </label>
      <TurnstileBox siteKey={turnstileSiteKey} onToken={setTurnstileToken} theme="light" />
      {error ? <AuthError>{error}</AuthError> : null}
      <button type="submit" disabled={loading} className={authButtonClass}>
        {loading ? "Opening checkout…" : plan.trialDays > 0 ? `Start ${plan.trialDays}-day trial` : "Continue to payment"}
      </button>
      <p className="text-center text-[12px] leading-snug text-[var(--text-3)]">
        {plan.trialDays > 0 ? `Your card is charged when the ${plan.trialDays}-day trial ends. ` : null}
        {AUTO_RENEW_NOTE}
      </p>
      <p className="text-center text-xs text-[var(--text-4)]">
        Have a licence code?{" "}
        <Link href="/signup?licence=1" className="text-[var(--brand-700)] underline-offset-2 hover:underline">
          Use it instead
        </Link>
      </p>
    </form>
  );
}
