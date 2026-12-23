"use client";

/**
 * HQ's "Getting set up" checklist for a business (src/lib/getting-started.ts, §424): invite the
 * team, connect Slack and Google, a first client and document, branding. Hidden once every step
 * is done or someone dismisses it. For the owner of a business being shown round (§274) it is one
 * line instead: "Finish setting up (n of 6)", linking to /app/welcome. Gitwork never gets either.
 */

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircleIcon } from "@heroicons/react/24/solid";
import { apiFetch } from "@/lib/api";
import { buttonStyles } from "@/components/ui/button-styles";
import type { SetupStep } from "@/lib/getting-started";

const KEY = ["workspace", "getting-started"] as const;

export function GettingStartedCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: () =>
      apiFetch<{ show: boolean; steps: SetupStep[]; welcome?: { done: number; total: number } | null }>("/api/workspace/getting-started"),
    staleTime: 60_000,
  });
  const dismiss = useMutation({
    mutationFn: () =>
      apiFetch("/api/workspace/getting-started", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss" }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
  if (data?.welcome) {
    return (
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label">Getting started</span>
          <span className="widget-header__status">
            {data.welcome.done} of {data.welcome.total} done
          </span>
        </div>
        <div className="widget-body flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[var(--text-2)]">A few steps to make Foundry yours. Each one can be skipped.</p>
          <Link href="/app/welcome" className={buttonStyles({ variant: "primary", size: "sm" })}>
            Finish setting up ({data.welcome.done} of {data.welcome.total})
          </Link>
        </div>
      </section>
    );
  }
  if (!data?.show || !Array.isArray(data.steps) || dismiss.isSuccess) return null;
  const done = data.steps.filter((s) => s.done).length;

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label">Getting set up</span>
        <span className="widget-header__status">
          {done} of {data.steps.length} done
        </span>
      </div>
      <ul className="widget-body grid gap-2 pb-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.steps.map((s) => (
          <li key={s.id}>
            <Link
              href={s.href}
              className="flex items-center gap-2 rounded-[6px] border border-[var(--border-2)] px-3 py-2.5 text-sm text-[var(--text-1)] transition hover:bg-[var(--surface-1)]"
            >
              {s.done ? (
                <CheckCircleIcon className="h-4 w-4 shrink-0 text-[var(--success-text)]" aria-label="Done" />
              ) : (
                <span className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-2)]" aria-hidden />
              )}
              <span className={s.done ? "text-[var(--text-3)] line-through" : undefined}>{s.label}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-end gap-3 px-4 pb-3">
        {dismiss.isError ? (
          <p role="alert" className="mr-auto text-xs text-[var(--danger-700)]">
            That didn&apos;t save. Try again.
          </p>
        ) : null}
        <button
          type="button"
          className={buttonStyles({ variant: "tertiary", size: "sm" })}
          disabled={dismiss.isPending}
          onClick={() => dismiss.mutate()}
        >
          {dismiss.isPending ? "Hiding…" : "Hide this"}
        </button>
      </div>
    </section>
  );
}
