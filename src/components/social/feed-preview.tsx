"use client";

/** Roughly how a post reads in someone's feed (§451): what shows before "more", then the image. */

import { useState, type ReactNode } from "react";
import { FEED_CUT, feedOpening } from "@/lib/social/feed";
import type { SocialPostFields } from "@/types/social";

export function FeedPreview({ post, name, role, children }: { post: SocialPostFields; name: string; role: string; /** The image. */ children: ReactNode }) {
  const [all, setAll] = useState(false);
  const opening = feedOpening(post.text);
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)]">
        <div className="flex items-center gap-2.5 p-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-sm font-semibold text-[var(--text-2)]" aria-hidden>
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--text-1)]">{name}</p>
            {role ? <p className="truncate text-xs text-[var(--text-3)]">{role}</p> : null}
          </div>
        </div>
        <p className="whitespace-pre-line px-3 pb-3 text-sm leading-[1.45] text-[var(--text-1)] [overflow-wrap:anywhere]">
          {all || !opening.cut ? post.text : opening.text}
          {opening.cut ? " " : null}
          {opening.cut ? (
            <button type="button" onClick={() => setAll(!all)} className="text-[var(--text-3)] hover:underline">
              {all ? "less" : "…more"}
            </button>
          ) : null}
        </p>
        {children}
      </div>
      <p className="text-xs text-[var(--text-4)]">A guide, not exact: LinkedIn cuts it after about three lines, or {FEED_CUT} characters.</p>
    </div>
  );
}
