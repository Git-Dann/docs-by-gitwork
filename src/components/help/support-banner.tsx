"use client";

/**
 * The support view's banner (CLAUDE.md §420): "Support view of <Business> (read-only) · ends
 * 14:30 · Leave", fixed to the foot of the screen while a platform admin looks at a business that
 * gave them access. It also:
 *   - logs each page they open, once per page per five minutes, in the business's audit log;
 *   - checks every minute whether the view has ended (expired, revoked, the business suspended)
 *     and, when it has, closes it and reloads, which puts them back in Gitwork.
 * Rendered with `live={false}` for a view that has just ended, so the cookie is cleared at once.
 */

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { supportEndsLabel } from "@/lib/support-access";

async function leave() {
  await fetch("/api/help/session", { method: "DELETE" }).catch(() => undefined);
}

export function SupportBanner({ live, workspaceName, expiresAt }: { live: boolean; workspaceName: string; expiresAt: string | null }) {
  const pathname = usePathname();
  const [leaving, setLeaving] = useState(false);

  // An ended view: close it (the GET clears the cookie and logs the end), then reload as yourself.
  useEffect(() => {
    if (live) return;
    void fetch("/api/help/session")
      .catch(() => undefined)
      .then(() => window.location.reload());
  }, [live]);

  // Every page opened, logged by the server (throttled there).
  useEffect(() => {
    if (!live || !pathname) return;
    void fetch("/api/help/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname }),
    }).catch(() => undefined);
  }, [live, pathname]);

  // Is it still live? Once a minute, and when the tab comes back.
  useEffect(() => {
    if (!live) return;
    const check = async () => {
      const res = await fetch("/api/help/session").catch(() => null);
      const body = (await res?.json().catch(() => null)) as { active?: boolean } | null;
      if (body && body.active === false) window.location.assign("/app/platform");
    };
    const t = window.setInterval(() => void check(), 60_000);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [live]);

  if (!live) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-4 z-[90] mx-auto flex max-w-xl flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-[10px] border border-amber-300 bg-amber-50 px-4 py-2 text-[13px] text-amber-900 shadow-[var(--shadow-md)]"
    >
      <span className="min-w-0 text-center">
        Support view of <span className="font-semibold">{workspaceName}</span> (read-only)
        {expiresAt ? <> · ends {supportEndsLabel(expiresAt)}</> : null}
      </span>
      <button
        type="button"
        disabled={leaving}
        className="font-semibold underline underline-offset-2 disabled:opacity-60"
        onClick={async () => {
          setLeaving(true);
          await leave();
          window.location.assign("/app/platform");
        }}
      >
        {leaving ? "Leaving…" : "Leave"}
      </button>
    </div>
  );
}
