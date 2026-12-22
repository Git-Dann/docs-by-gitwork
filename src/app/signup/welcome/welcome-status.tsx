"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const POLL_MS = 2000;
const GIVE_UP_AFTER = 45;

/** Asks /api/signup/checkout every two seconds until the business exists (§422). */
export function WelcomeStatus({ sessionId }: { sessionId: string }) {
  const [state, setState] = useState<"pending" | "ready" | "slow" | "unknown">(sessionId ? "pending" : "unknown");

  useEffect(() => {
    if (!sessionId) return;
    let tries = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      tries += 1;
      try {
        const res = await fetch(`/api/signup/checkout?session_id=${encodeURIComponent(sessionId)}`, { cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as { status?: string };
        if (stopped) return;
        if (data.status === "ready") return setState("ready");
        if (data.status === "unknown" && tries > 3) return setState("unknown");
      } catch {
        // Try again on the next tick.
      }
      if (tries >= GIVE_UP_AFTER) return setState("slow");
      timer = setTimeout(ask, POLL_MS);
    };
    void ask();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId]);

  if (state === "ready") {
    return (
      <div role="status" className="space-y-3 text-sm text-[var(--text-2)]">
        <p>Your business is ready.</p>
        <p>
          <strong className="text-[var(--text-1)]">Check your email</strong> for a link to set your password. It works for 72 hours.
        </p>
        <p className="text-[var(--text-3)]">Nothing there? Check your spam folder.</p>
      </div>
    );
  }
  if (state === "slow") {
    return (
      <div role="status" className="space-y-3 text-sm text-[var(--text-2)]">
        <p>Your payment went through, and we&rsquo;re still setting your business up.</p>
        <p>You&rsquo;ll get an email with a link to set your password in the next few minutes. You can close this page.</p>
      </div>
    );
  }
  if (state === "unknown") {
    return (
      <div role="status" className="space-y-3 text-sm text-[var(--text-2)]">
        <p>We couldn&rsquo;t find this purchase.</p>
        <p className="text-[var(--text-3)]">
          If you paid, you&rsquo;ll get an email with a link to set your password. If nothing arrives, email{" "}
          <a href="mailto:hello@gitwork.co.uk" className="underline">
            hello@gitwork.co.uk
          </a>
          . <Link href="/pricing" className="underline">Back to pricing</Link>
        </p>
      </div>
    );
  }
  return (
    <p role="status" aria-live="polite" className="text-sm text-[var(--text-2)]">
      Setting up your business. This takes a few seconds…
    </p>
  );
}
