"use client";

/**
 * What a member of a suspended business sees in place of /app (§368). Plain on purpose: it
 * says the business is suspended and who to ask, never the platform admin's reason. Someone who
 * belongs to another business can open that one instead; signing out always works.
 */

import { signOut, useSession } from "next-auth/react";
import { useState } from "react";
import { authButtonClass } from "@/components/auth/auth-card";

export function SuspendedBusinessActions({ others }: { others: { id: string; name: string }[] }) {
  const { update } = useSession();
  const [opening, setOpening] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      {others.map((w) => (
        <button
          key={w.id}
          type="button"
          className={authButtonClass}
          disabled={opening !== null}
          onClick={async () => {
            setOpening(w.id);
            await update({ workspaceId: w.id });
            // A full load, so every cached query is read again for the other business.
            window.location.assign("/app");
          }}
        >
          {opening === w.id ? "Opening…" : `Open ${w.name}`}
        </button>
      ))}
      <button
        type="button"
        onClick={() => void signOut({ callbackUrl: "/login" })}
        className="block w-full rounded-[10px] border border-[var(--border-2)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--text-2)] transition hover:bg-[var(--surface-2)]"
      >
        Sign out
      </button>
    </div>
  );
}

/**
 * A business waiting to be deleted (§420): the export link for its Super Admins, and how to reach
 * support, above the usual Open another business / Sign out.
 */
export function ScheduledDeletionActions({ exportUrl, supportEmail }: { exportUrl: string | null; supportEmail: string | null }) {
  if (!exportUrl && !supportEmail) return null;
  return (
    <div className="mb-3 space-y-3">
      {exportUrl ? (
        <a href={exportUrl} className={`block ${authButtonClass}`}>
          Download your data
        </a>
      ) : null}
      {supportEmail ? (
        <p className="text-center text-[13px] text-[var(--text-3)]">
          Contact support at{" "}
          <a href={`mailto:${supportEmail}`} className="font-medium text-[var(--text-1)] underline">
            {supportEmail}
          </a>
        </p>
      ) : null}
    </div>
  );
}
