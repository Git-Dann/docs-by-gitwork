import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { companyDisclosureLine } from "@/lib/gitwork";
import { FOUNDRY_LEGAL_LINKS, FOUNDRY_PAGES } from "@/lib/foundry-public-links";

/**
 * The frame for Foundry's own public pages (§426): /foundry/support and /foundry/connectors.
 * A logo, one readable column, and a footer with the legal pages and the company disclosure a
 * UK limited company owes on its websites. App tokens, so it follows light and dark.
 */
export function FoundryPublicPage({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[var(--surface-1)] text-[var(--text-1)]">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-5 sm:px-6">
        <Link href="/login" aria-label="Foundry: sign in" className="inline-flex items-center gap-2">
          <Image src="/foundry-mark.png" alt="" width={28} height={28} className="rounded-md" />
          <span className="text-[15px] font-semibold tracking-tight">Foundry</span>
        </Link>
        <Link href="/login" className="app-button app-button-secondary app-button-sm">
          Sign in
        </Link>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pb-16 sm:px-6">
        <p className="mt-6 font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-3)]">{eyebrow}</p>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">{title}</h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--text-2)]">{lead}</p>
        <div className="mt-8 space-y-6">{children}</div>
      </main>

      <footer className="border-t border-[var(--border-1)]">
        <div className="mx-auto w-full max-w-3xl px-4 py-8 text-xs text-[var(--text-3)] sm:px-6">
          <nav aria-label="Legal and help" className="flex flex-wrap gap-x-4 gap-y-2">
            <Link href={FOUNDRY_PAGES.support} className="hover:underline">Support</Link>
            <Link href={FOUNDRY_PAGES.connectors} className="hover:underline">Claude and ChatGPT</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.privacy} className="hover:underline">Privacy notice</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.terms} className="hover:underline">Terms of service</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.dpa} className="hover:underline">Data processing agreement</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.subprocessors} className="hover:underline">Subprocessors</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.security} className="hover:underline">Security</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.cookies} className="hover:underline">Cookies</Link>
            <Link href={FOUNDRY_LEGAL_LINKS.accessibility} className="hover:underline">Accessibility</Link>
          </nav>
          <p className="mt-4">{companyDisclosureLine()}</p>
        </div>
      </footer>
    </div>
  );
}

/** One section of a public page: a mono header and its body, in a card. */
export function PublicSection({ id, number, title, children }: { id?: string; number: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="app-card p-5 sm:p-6">
      <h2 className="font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-3)]">
        {number} {"//"} {title}
      </h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-[var(--text-2)] [&_a]:text-[var(--brand-700)] [&_a]:underline [&_strong]:text-[var(--text-1)]">
        {children}
      </div>
    </section>
  );
}
