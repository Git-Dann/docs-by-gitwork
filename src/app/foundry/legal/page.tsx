import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_DOCUMENTS, PRIVACY_CHOICES_PATH, PRIVACY_REQUEST_PATH, legalPath } from "@/lib/legal";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Legal | Foundry by Gitwork",
  description: "Foundry's privacy notice, terms, data processing agreement, sub-processors, cookies, security and AI transparency.",
  alternates: { canonical: "https://foundry.gitwork.co.uk/foundry/legal" },
};

/** The list of Foundry's legal documents (§425). */
export default function LegalIndexPage() {
  return (
    <div>
      <h1 className="text-[28px] font-normal leading-tight text-[var(--text-1)] sm:text-[34px]" style={{ fontFamily: "var(--font-display)" }}>
        Foundry legal
      </h1>
      <p className="mt-2 max-w-[60ch] text-[14px] text-[var(--text-3)]">
        The documents that govern Foundry, the platform Gitwork runs for businesses. Gitwork&rsquo;s agency work has its own
        policies at gitwork.co.uk.
      </p>

      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {LEGAL_DOCUMENTS.map((d) => (
          <li key={d.slug}>
            <Link
              href={legalPath(d.slug)}
              className="block h-full rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4 transition-colors hover:border-[var(--border-2)]"
            >
              <span className="block text-[15px] font-semibold text-[var(--text-1)]">{d.title}</span>
              <span className="mt-1 block text-[13px] text-[var(--text-3)]">{d.summary}</span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        <Link href={PRIVACY_CHOICES_PATH} className="block rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4 hover:border-[var(--border-2)]">
          <span className="block text-[15px] font-semibold text-[var(--text-1)]">Your privacy choices</span>
          <span className="mt-1 block text-[13px] text-[var(--text-3)]">Opt out of sale or sharing, and how we honour Global Privacy Control.</span>
        </Link>
        <Link href={PRIVACY_REQUEST_PATH} className="block rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4 hover:border-[var(--border-2)]">
          <span className="block text-[15px] font-semibold text-[var(--text-1)]">Make a privacy request</span>
          <span className="mt-1 block text-[13px] text-[var(--text-3)]">Ask to see, correct or delete your personal data.</span>
        </Link>
      </div>
    </div>
  );
}
