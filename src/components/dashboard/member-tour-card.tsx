"use client";

/**
 * "What you can see" (CLAUDE.md §274): a one-time panel on HQ for someone who has just joined a
 * new business, listing the products their role and their business give them. Shown only when
 * /api/account says so (`memberTour`), which is never for Gitwork or a workspace that existed
 * before onboarding. Dismissal is remembered in this browser; storage that throws or is empty
 * just shows the panel again, which is harmless.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { useAccount } from "@/hooks/use-account";
import { tourModulesFor } from "@/lib/welcome";
import { ROLES } from "@/types/auth";

const DISMISS_KEY = "foundry.memberTour.dismissed";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, "1");
  } catch {
    // Private mode or blocked storage: the panel simply comes back next time.
  }
}

export function MemberTourCard() {
  const { data } = useAccount();
  // Start hidden, so the server render and the first client render agree.
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => setDismissed(readDismissed()), []);

  if (!data?.memberTour || dismissed) return null;
  const modules = tourModulesFor({
    role: data.role,
    permissions: data.permissions,
    workspaceModules: data.workspaceModules ?? null,
  });
  const roleLabel = data.roleLabel ?? ROLES.find((r) => r.id === data.role)?.label ?? data.role;

  return (
    <section className="widget-card" aria-label="What you can see">
      <div className="widget-header">
        <span className="widget-header__label">What you can see</span>
        <button
          type="button"
          onClick={() => {
            writeDismissed();
            setDismissed(true);
          }}
          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-3)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
          aria-label="Dismiss"
        >
          <XMarkIcon className="h-4 w-4" />
        </button>
      </div>
      <div className="widget-body space-y-3">
        <p className="text-sm text-[var(--text-2)]">
          Welcome. You joined as <strong className="font-medium text-[var(--text-1)]">{roleLabel}</strong>.{" "}
          {modules.length
            ? "These are the parts of Foundry you can open:"
            : "You can't open any products yet. Ask whoever invited you to switch on the ones you need."}
        </p>
        {modules.length ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {modules.map((m) => (
              <li key={m.id}>
                <Link
                  href={m.href}
                  className="block h-full rounded-[6px] border border-[var(--border-2)] px-3 py-2.5 transition hover:bg-[var(--surface-1)]"
                >
                  <span className="block text-sm font-medium text-[var(--text-1)]">{m.label}</span>
                  <span className="block text-xs leading-5 text-[var(--text-3)]">{m.line}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs text-[var(--text-4)]">
          Your own details and password are in{" "}
          <Link href="/app/settings/account" className="underline underline-offset-2 hover:text-[var(--text-2)]">
            Settings → Account
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
