import Link from "next/link";
import { LEGAL_FOOTER_LINKS, legalPath } from "@/lib/legal";
import { cn } from "@/lib/format";

/**
 * Privacy · Terms · Cookies · Your privacy choices: Foundry's own legal pages (§425), for the
 * footer of every public Foundry page. "Cookies" says what the cookie policy says: only essential
 * cookies, so there is no consent banner to show (PECR regulation 6(4) exempts them).
 */
export function LegalFooterLinks({ className, linkClassName }: { className?: string; linkClassName?: string }) {
  return (
    <nav aria-label="Foundry legal" className={cn("flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5", className)}>
      {LEGAL_FOOTER_LINKS.map((l) => (
        <Link key={l.href} href={l.href} className={cn("text-xs text-[var(--text-3)] hover:text-[var(--text-1)]", linkClassName)}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

/** One line for a footer: the cookie position in plain words, linking the policy. */
export function EssentialCookiesNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-[11px] text-[var(--text-4)]", className)}>
      Cookies: we use only essential cookies.{" "}
      <Link href={legalPath("cookie-policy")} className="underline underline-offset-2 hover:text-[var(--text-2)]">
        Cookie policy
      </Link>
    </p>
  );
}
