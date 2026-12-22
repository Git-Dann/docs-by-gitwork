"use client";

/**
 * The Platform console's pages (CLAUDE.md §421): Businesses at /app/platform, Payments at
 * /app/platform/payments. The house pick-one look (Segmented), as links.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/format";

const PAGES = [
  { href: "/app/platform", label: "Businesses" },
  { href: "/app/platform/payments", label: "Payments" },
] as const;

/** Pure: which page is current. Payments wins for anything under it; everything else is Businesses. */
export function currentPlatformPage(pathname: string | null): (typeof PAGES)[number]["href"] {
  return pathname?.startsWith("/app/platform/payments") ? "/app/platform/payments" : "/app/platform";
}

export function PlatformNav() {
  const current = currentPlatformPage(usePathname());
  return (
    <nav aria-label="Platform" className="inline-flex rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
      {PAGES.map((p) => (
        <Link
          key={p.href}
          href={p.href}
          aria-current={current === p.href ? "page" : undefined}
          className={cn(
            "inline-flex items-center rounded-[6px] px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.08em] transition",
            current === p.href ? "bg-[var(--surface-0)] text-[var(--brand-700)] shadow-[var(--shadow-sm)]" : "text-[var(--text-3)] hover:text-[var(--text-1)]",
          )}
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
