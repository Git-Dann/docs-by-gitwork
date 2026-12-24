"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { usePermissions } from "@/hooks/use-permissions";
import { cn } from "@/lib/format";

type CodeTab = { href: string; label: string; devsignal?: boolean };

/**
 * Staff (formerly Code, CLAUDE.md §87): the people, then Hiring — the developer
 * vetting that used to be the whole module. Hiring is a workspace module of its own
 * (`devsignal`, src/lib/workspace-modules.ts), so a business without it sees Staff only.
 */
const staffTabs: readonly CodeTab[] = [
  { href: "/app/staff", label: "People" },
  { href: "/app/staff/developers", label: "Developers" },
  // Leavers (developers included) are under People → Archived, not a tab of their own.
];

const hiringTabs: readonly CodeTab[] = [
  // Hiring opens on Pipeline. Its old Overview is Developers → Insights (Staff audit, Nov 2026).
  { href: "/app/staff/hiring/pipeline", label: "Pipeline" },
  { href: "/app/staff/hiring/devsignal", label: "DevSignal", devsignal: true },
];

/** Pages under /app/staff that are their own tab, not a person's profile. */
const STAFF_SIBLINGS = ["/app/staff/suppliers", "/app/staff/developers", "/app/staff/hiring"];

/** Is `tab` the active one for the current path? Overview is the bare /app/staff/hiring
 *  page only; every other tab also matches its own sub-routes (detail pages) so the
 *  tab stays lit when you drill in. */
export function isTabActive(href: string, pathname: string): boolean {
  if (href === "/app/staff/hiring") return pathname === "/app/staff/hiring";
  // People owns profiles (/app/staff/[id]) but not its sibling tabs, which live under the
  // same prefix: Suppliers, Developers and the Hiring pages.
  if (href === "/app/staff") {
    return pathname === href || (pathname.startsWith("/app/staff/") && !STAFF_SIBLINGS.some((s) => pathname === s || pathname.startsWith(s + "/")));
  }
  return pathname === href || pathname.startsWith(href + "/");
}

export function CodeClearTabs() {
  const pathname = usePathname();
  const { canManageDevSignal, canManageHr, hasModule } = usePermissions();
  // DevSignal (dev vetting) is permission-gated — only show its tab to those who can reach it.
  const hiring = hasModule("devsignal") ? hiringTabs.filter((t) => !t.devsignal || canManageDevSignal) : [];

  const tab = (item: CodeTab) => {
    const active = isTabActive(item.href, pathname);
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "inline-flex items-center rounded-[6px] border px-3 py-1.5 text-[13px] font-medium transition",
          active
            ? "border-[var(--brand-600)] bg-[var(--surface-brand)] text-[var(--brand-700)]"
            : "border-[var(--border-2)] bg-[var(--surface-0)] text-[var(--text-3)] hover:border-[var(--border-1)] hover:text-[var(--text-1)]",
        )}
      >
        {item.label}
      </Link>
    );
  };

  return (
    <nav aria-label="Staff" className="flex flex-wrap items-center gap-2">
      {staffTabs.map(tab)}
      {/* HR only: the companies people are supplied through (docs/hr-platform.md). */}
      {canManageHr ? tab({ href: "/app/staff/suppliers", label: "Suppliers" }) : null}
      {hiring.length ? (
        <>
          <span aria-hidden className="mx-1 h-5 w-px bg-[var(--border-2)]" />
          <span className="font-mono text-[10px] uppercase tracking-[1.2px] text-[var(--text-4)]">Hiring</span>
          {hiring.map(tab)}
        </>
      ) : null}
    </nav>
  );
}

export function WidgetCard({
  number,
  name,
  status,
  statusTone = "info",
  children,
  className,
  bodyClassName,
  action,
}: {
  number: string;
  name: string;
  status?: string;
  /** A small control in the header, beside the status (e.g. Edit), so it costs no row of its own. */
  action?: React.ReactNode;
  statusTone?: "info" | "success" | "warning" | "danger" | "muted";
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const dotTone =
    statusTone === "success"
      ? "widget-status-dot--success"
      : statusTone === "warning"
        ? "widget-status-dot--warning"
        : statusTone === "danger"
          ? "widget-status-dot--danger"
          : statusTone === "info"
            ? "widget-status-dot--info"
            : "";

  return (
    <section className={cn("widget-card", className)}>
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{number}</span>
          <span className="mx-1.5 text-[var(--text-4)]">{"//"}</span>
          {name}
        </span>
        {status || action ? (
          <span className="flex min-w-0 items-center gap-3">
            {status ? (
              <span className="widget-header__status">
                <span className={cn("widget-status-dot", dotTone)} aria-hidden />
                {status}
              </span>
            ) : null}
            {action}
          </span>
        ) : null}
      </div>
      <div className={cn("widget-body", bodyClassName)}>{children}</div>
    </section>
  );
}

export function EmptyState({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  return (
    <div className="app-card flex min-h-[180px] items-center justify-center p-8 text-center">
      <div className="max-w-sm">
        <p className="text-lg font-semibold text-[var(--text-1)]">{title}</p>
        <p className="mt-2 text-sm leading-6 text-[var(--text-3)]">{body}</p>
      </div>
    </div>
  );
}
