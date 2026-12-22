"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LEGAL_DOCUMENTS, PRIVACY_CHOICES_PATH, PRIVACY_REQUEST_PATH, LEGAL_BASE_PATH, legalPath } from "@/lib/legal";
import { cn } from "@/lib/format";

const ITEMS = [
  { href: LEGAL_BASE_PATH, label: "All documents" },
  ...LEGAL_DOCUMENTS.map((d) => ({ href: legalPath(d.slug), label: d.title })),
  { href: PRIVACY_CHOICES_PATH, label: "Your privacy choices" },
  { href: PRIVACY_REQUEST_PATH, label: "Make a privacy request" },
];

/** The documents, as a wrapping list on a phone and a column beside the text from `lg`. */
export function LegalNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Legal documents">
      <ul className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-0.5">
        {ITEMS.map((item) => {
          const active = pathname === item.href;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "block rounded-[6px] px-2.5 py-1.5 text-[13px] leading-snug transition-colors",
                  "border border-[var(--border-1)] lg:border-transparent",
                  active
                    ? "bg-[var(--surface-brand-soft)] font-medium text-[var(--text-1)]"
                    : "text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
