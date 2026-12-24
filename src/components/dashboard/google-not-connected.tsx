"use client";

import type { ReactNode } from "react";

/** Mail and Calendar without a Google sign-in that covers them: what's missing and the way back. */
export function GoogleNotConnected({ what, icon }: { what: "Gmail" | "Calendar"; icon: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
      {icon}
      <div>
        <p className="text-xs font-semibold text-[var(--text-1)]">{what} not connected</p>
        <p className="mt-0.5 text-xs text-[var(--text-3)]">Sign out and back in to grant {what} access</p>
      </div>
      <button
        type="button"
        onClick={() => void import("next-auth/react").then(({ signOut }) => signOut({ callbackUrl: "/login" }))}
        className="rounded-[6px] bg-[var(--brand-700)] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--brand-800)]"
      >
        Re-connect via Google
      </button>
    </div>
  );
}
