"use client";

/** One message in a help request's conversation (§420): Platform's inbox and Settings → Support. */

import { cn, formatRelative } from "@/lib/format";

export function Message({ author, when, body, ours = false }: { author: string; when: string; body: string; ours?: boolean }) {
  return (
    <li className={cn("rounded-[6px] border px-3 py-2", ours ? "border-[var(--brand-200)] bg-[var(--brand-50)]" : "border-[var(--border-2)] bg-[var(--surface-0)]")}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[12px] text-[var(--text-3)]">
        <span className="font-medium text-[var(--text-1)]">{author}</span>
        <time dateTime={when} className="font-mono text-[11px] text-[var(--text-4)]">{formatRelative(when)}</time>
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-1)]">{body}</p>
    </li>
  );
}
