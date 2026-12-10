"use client";

/**
 * The billing banner across the top of /app (CLAUDE.md §272): the last days of a free trial,
 * a payment that failed, or a workspace that has gone read-only. Its text comes from
 * src/lib/billing-rules.ts via /api/account, which sends null for a complimentary workspace
 * (Gitwork, and every one made before billing) and while billing is off, so they never see it.
 * Web only: the iOS app has no banner and no billing link (docs/setup/app-store.md §4).
 */

import Link from "next/link";
import { ExclamationTriangleIcon, InformationCircleIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";

export function BillingBanner({
  billing,
  canManage,
}: {
  billing: { text: string; urgent: boolean } | null | undefined;
  canManage: boolean;
}) {
  if (!billing) return null;
  const Icon = billing.urgent ? ExclamationTriangleIcon : InformationCircleIcon;
  return (
    <div
      role={billing.urgent ? "alert" : "status"}
      className={cn(
        "border-b border-[var(--border-2)] px-6 py-2.5 sm:px-8",
        billing.urgent ? "bg-[var(--danger-50)]" : "bg-[var(--surface-brand)]",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="flex min-w-0 items-start gap-2.5 text-sm text-[var(--text-2)]">
          <Icon
            className={cn("mt-0.5 h-5 w-5 shrink-0", billing.urgent ? "text-[var(--danger-500)]" : "text-[var(--brand-600)]")}
            aria-hidden
          />
          <span className="min-w-0">
            {billing.text}
            {canManage ? null : <span className="text-[var(--text-3)]"> Ask an owner of this business.</span>}
          </span>
        </p>
        {canManage ? (
          <Link href="/app/settings/billing" className="app-button app-button-secondary app-button-sm shrink-0">
            Go to Billing
          </Link>
        ) : null}
      </div>
    </div>
  );
}
