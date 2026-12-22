import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { PRIVACY_REQUEST_PATH, gpcRequested, legalPath } from "@/lib/legal";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your privacy choices | Foundry by Gitwork",
  description: "Opt out of the sale or sharing of your personal information, and how Foundry honours Global Privacy Control.",
  alternates: { canonical: "https://foundry.gitwork.co.uk/foundry/legal/privacy-choices" },
};

/**
 * "Your privacy choices" (CLAUDE.md §425): the opt-out link California's regulations describe
 * (CCPA regulations, sections 7013 and 7015). Foundry sells and shares nothing, so there is nothing to switch off,
 * but a request is still accepted and recorded. Reads `Sec-GPC` from this very request to tell the
 * visitor whether their browser is already asking.
 */
export default async function PrivacyChoicesPage() {
  const gpc = gpcRequested(await headers());
  return (
    <div className="max-w-[68ch]">
      <h1 className="text-[28px] font-normal leading-tight text-[var(--text-1)] sm:text-[34px]" style={{ fontFamily: "var(--font-display)" }}>
        Your privacy choices
      </h1>

      <div className="legal-prose mt-5">
        <p>
          <strong>Foundry does not sell your personal information, and does not share it for cross-context behavioural
          advertising.</strong> We run no advertising, no advertising cookies and no third-party analytics. That is true for
          everyone, wherever you live, so there is nothing you need to switch off.
        </p>
        <p>
          You can still ask us to record an opt-out, and we will. If you live in California, Colorado, Connecticut, Virginia,
          Texas or another US state with a similar law, this is your &ldquo;Do Not Sell or Share My Personal Information&rdquo;
          and &ldquo;Limit the Use of My Sensitive Personal Information&rdquo; choice.
        </p>
      </div>

      <section aria-labelledby="gpc" className="mt-6 rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4">
        <h2 id="gpc" className="text-[15px] font-semibold text-[var(--text-1)]">
          Global Privacy Control
        </h2>
        <p className="mt-1.5 text-[14px] text-[var(--text-2)]" role="status">
          {gpc
            ? "Your browser is sending a Global Privacy Control signal. We treat it as a request to opt out of the sale and sharing of your personal information. If you are signed in to Foundry, we record it on your account."
            : "Your browser is not sending a Global Privacy Control signal. If you turn it on, we treat it as a request to opt out of sale and sharing, without you doing anything else."}
        </p>
      </section>

      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        <Link href={`${PRIVACY_REQUEST_PATH}?kind=OPT_OUT`} className="app-button app-button-primary app-button-md justify-center">
          Opt out of sale or sharing
        </Link>
        <Link href={PRIVACY_REQUEST_PATH} className="app-button app-button-secondary app-button-md justify-center">
          Another privacy request
        </Link>
      </div>

      <p className="mt-6 text-[13px] text-[var(--text-3)]">
        More in our <Link href={legalPath("privacy-notice")} className="underline underline-offset-2">privacy notice</Link> and the{" "}
        <Link href={legalPath("ccpa-notice-at-collection")} className="underline underline-offset-2">
          notice at collection for California
        </Link>
        .
      </p>
    </div>
  );
}
