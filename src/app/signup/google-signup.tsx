import { legalPath } from "@/lib/legal";

/**
 * "Continue with Google" on /signup (§424). Asks only for the business name; the owner's name and
 * verified email come from Google, so there is no confirmation email. A plain GET form, so it
 * works without JavaScript.
 */
export function GoogleSignup() {
  return (
    <form action="/api/signup/google/start" method="get" className="space-y-3">
      <label className="block space-y-1.5">
        <span className="block text-sm font-medium text-[var(--text-2)]">Business name</span>
        <input name="businessName" required minLength={2} maxLength={80} autoComplete="organization" className="app-input w-full text-base sm:text-sm" />
      </label>
      {/* Required (§425), as on the password form: the server refuses the start without it. */}
      <label className="flex items-start gap-2.5 text-sm text-[var(--text-2)]">
        <input type="checkbox" name="acceptTerms" value="1" required className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-700)]" />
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
      <button
        type="submit"
        className="w-full rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--text-1)] transition hover:bg-[var(--surface-1)]"
      >
        Continue with Google
      </button>
      <p className="text-center text-xs text-[var(--text-4)]">Uses your Google name and email, and connects your calendar and Drive.</p>
    </form>
  );
}
