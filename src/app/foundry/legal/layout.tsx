import Image from "next/image";
import Link from "next/link";
import "./legal.css";
import { LEGAL_REVIEWED } from "@/lib/legal";
import { companyDisclosureLine } from "@/lib/gitwork";
import { EssentialCookiesNote, LegalFooterLinks } from "@/components/legal/legal-footer-links";
import { LegalNav } from "./legal-nav";

/**
 * Foundry's own legal pages (CLAUDE.md §425): public, indexable, readable on a phone. Every page
 * shows a "Draft" banner until LEGAL_REVIEWED in src/lib/legal.ts is flipped.
 */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--surface-1)] text-[var(--text-1)]">
      <header className="border-b border-[var(--border-1)] bg-[var(--surface-0)]">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/foundry/legal" className="flex items-center gap-2" aria-label="Foundry legal documents">
            <Image src="/foundry-logo.svg" alt="Foundry" width={96} height={28} />
          </Link>
          <Link href="/login" className="text-[13px] text-[var(--text-3)] hover:text-[var(--text-1)]">
            Sign in
          </Link>
        </div>
      </header>

      {LEGAL_REVIEWED ? null : (
        <div role="note" className="border-b border-[var(--warning-500)]/30 bg-[var(--warning-50)]">
          <p className="mx-auto max-w-[1120px] px-4 py-2.5 text-[13px] text-[var(--text-1)] sm:px-6">
            <strong>Draft, not yet reviewed.</strong> These documents are being prepared and have not been reviewed by a
            lawyer. Parts marked like <mark className="legal-placeholder">[[THIS]]</mark> are still to be filled in.
          </p>
        </div>
      )}

      <div className="mx-auto max-w-[1120px] px-4 py-6 sm:px-6 lg:grid lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10 lg:py-10">
        <aside className="mb-6 lg:mb-0">
          <div className="lg:sticky lg:top-6">
            <LegalNav />
          </div>
        </aside>
        <main id="main-content" className="min-w-0">
          {children}
        </main>
      </div>

      <footer className="border-t border-[var(--border-1)] bg-[var(--surface-0)]">
        <div className="mx-auto max-w-[1120px] space-y-2.5 px-4 py-6 text-center sm:px-6">
          <LegalFooterLinks />
          <EssentialCookiesNote />
          <p className="text-[11px] leading-relaxed text-[var(--text-4)]">{companyDisclosureLine()}</p>
        </div>
      </footer>
    </div>
  );
}
