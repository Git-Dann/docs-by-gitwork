import type { Metadata } from "next";
import Link from "next/link";
import { PRIVACY_REQUEST_KINDS, type PrivacyRequestKind } from "@/lib/privacy-requests";
import { legalPath } from "@/lib/legal";
import { PrivacyRequestForm } from "./privacy-request-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Make a privacy request | Foundry by Gitwork",
  description: "Ask to see, correct or delete the personal data Foundry holds about you, or to opt out of sale or sharing.",
  alternates: { canonical: "https://foundry.gitwork.co.uk/foundry/legal/privacy-request" },
};

/**
 * The public privacy request form (CLAUDE.md §425), for anyone, account or not. Signed-in people
 * can also download their data and ask for deletion from Settings → Account.
 */
export default async function PrivacyRequestPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  const initialKind = (PRIVACY_REQUEST_KINDS as readonly string[]).includes(kind ?? "") ? (kind as PrivacyRequestKind) : "ACCESS";
  return (
    <div className="max-w-[60ch]">
      <h1 className="text-[28px] font-normal leading-tight text-[var(--text-1)] sm:text-[34px]" style={{ fontFamily: "var(--font-display)" }}>
        Make a privacy request
      </h1>
      <div className="legal-prose mt-4">
        <p>
          Ask to see, correct or delete the personal data Foundry holds about you, or to opt out of sale or sharing. We
          answer within one month. We may need to check it&rsquo;s you before we act, usually by writing to the email
          address below.
        </p>
        <p>
          If a business you work with uses Foundry and your request is about what they keep there (their clients, tasks or
          documents), they decide what happens to it. We will pass your request on to them. See the{" "}
          <Link href={legalPath("privacy-notice")}>privacy notice</Link>.
        </p>
        <p>
          Have a Foundry account? You can download your data, or ask for your account to be deleted, yourself in Settings →
          Profile.
        </p>
      </div>
      <div className="mt-6 rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4 sm:p-6">
        <PrivacyRequestForm initialKind={initialKind} turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null} />
      </div>
    </div>
  );
}
