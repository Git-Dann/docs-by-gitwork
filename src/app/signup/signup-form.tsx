"use client";

import { useState } from "react";
import { AuthError, AuthField, authButtonClass } from "@/components/auth/auth-card";
import { TurnstileBox } from "@/components/pulse/turnstile-box";
import { legalPath } from "@/lib/legal";

/**
 * The sign-up form (§272). Nothing is created until the emailed link is followed. `planId` is a
 * no-card plan chosen on /pricing (§422); a licence code, when given, makes the business licensed
 * on the code's plan instead of a trial.
 */
export function SignupForm({
  turnstileSiteKey,
  planId = null,
  showLicence = false,
}: {
  turnstileSiteKey: string | null;
  planId?: string | null;
  showLicence?: boolean;
}) {
  const [businessName, setBusinessName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [licenceOpen, setLicenceOpen] = useState(showLicence);
  const [licenceCode, setLicenceCode] = useState("");
  // A honeypot: hidden from people, so only a bot fills it.
  const [website, setWebsite] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (!acceptTerms) return setError("Tick the box to agree to the Terms and confirm you have read the Privacy notice.");
    if (turnstileSiteKey && !turnstileToken) return setError("Wait a moment for the check that you're human, then try again.");
    setLoading(true);
    try {
      const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName,
          name,
          email,
          password,
          acceptTerms,
          website,
          turnstileToken: turnstileToken ?? undefined,
          ...(planId ? { planId } : {}),
          ...(licenceOpen && licenceCode.trim() ? { licenceCode: licenceCode.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <div role="status" className="space-y-3 text-sm text-[var(--text-2)]">
        <p>
          We&rsquo;ve sent a link to <strong className="text-[var(--text-1)]">{email.trim()}</strong>. Open it to confirm your email
          and start {licenceOpen && licenceCode.trim() ? "your business" : "your trial"}. It works for 24 hours.
        </p>
        <p className="text-[var(--text-3)]">Nothing there? Check your spam folder.</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <AuthField label="Business name">
        <input
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          required
          maxLength={80}
          autoComplete="organization"
          className="app-input w-full text-base sm:text-sm"
        />
      </AuthField>
      <AuthField label="Your name">
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="name" className="app-input w-full text-base sm:text-sm" />
      </AuthField>
      <AuthField label="Work email">
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
          className="app-input w-full text-base sm:text-sm"
        />
      </AuthField>
      <AuthField label="Choose a password">
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          className="app-input w-full text-base sm:text-sm"
        />
      </AuthField>
      {licenceOpen ? (
        <AuthField label="Licence code">
          <input
            value={licenceCode}
            onChange={(e) => setLicenceCode(e.target.value)}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="FNDY-XXXX-XXXX-XXXX"
            className="app-input w-full font-mono text-base sm:text-sm"
          />
        </AuthField>
      ) : (
        <button type="button" onClick={() => setLicenceOpen(true)} className="text-sm text-[var(--brand-700)] underline-offset-2 hover:underline">
          Have a licence code?
        </button>
      )}
      <div aria-hidden className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      {/* Required (§425): the owner agrees for the business, and the version is stored on both. */}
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
          . The trial is free and ends on its own; nothing renews unless you choose a paid plan.
        </span>
      </label>
      <TurnstileBox siteKey={turnstileSiteKey} onToken={setTurnstileToken} theme="light" />
      {error ? <AuthError>{error}</AuthError> : null}
      <button type="submit" disabled={loading} className={authButtonClass}>
        {loading ? "Sending…" : licenceOpen && licenceCode.trim() ? "Start with my licence" : "Start my free trial"}
      </button>
    </form>
  );
}
