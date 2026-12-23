"use client";

/**
 * One post in the planner (§444): the image, the opening lines, and the buttons that get it out.
 * Everything someone needs on the day is here without opening it.
 */

import { useState } from "react";
import { ArrowDownTrayIcon, CheckIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, PencilSquareIcon, PhotoIcon, ShareIcon, TrashIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import type { SocialPostFields } from "@/types/social";
import { ArtImage } from "./art-image";
import { pagesOf, type PostActions } from "./post-actions";

export function dayLabel(date: string | null): string {
  if (!date) return "No day yet";
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));
}

export function PostCard({
  post,
  forId,
  actions,
  canShare,
  draft,
  posted,
  onOpen,
  onSave,
  onPosted,
  onDelete,
}: {
  post: SocialPostFields;
  forId: string;
  actions: PostActions;
  /** The device has a share sheet that takes pictures: phones, mostly. */
  canShare: boolean;
  draft: boolean;
  posted: boolean;
  onOpen: () => void;
  onSave?: () => Promise<void>;
  onPosted?: () => void;
  onDelete: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = (id: string, f: () => Promise<unknown>) => async () => {
    setBusy(id);
    try {
      await f();
    } finally {
      setBusy(null);
    }
  };
  const pages = pagesOf(post);
  const carousel = pages.length > 1;
  const [first, ...rest] = post.text.split("\n").filter((l) => l.trim());

  return (
    <article className="app-card flex min-w-0 flex-col overflow-hidden rounded-[10px]">
      <div className="relative">
        <button type="button" onClick={onOpen} aria-label={`Open “${first ?? "post"}”`} className="block w-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brand-600)]">
          <ArtImage art={pages[0]} page={1} pages={pages.length} forId={forId} />
        </button>
        {carousel ? (
          <span className="pointer-events-none absolute right-2 top-2 rounded-[6px] bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{pages.length} pages</span>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-3)]">
          <span className={cn(!post.date && "text-[var(--text-4)]")}>{dayLabel(post.date)}</span>
          {post.about ? <span className="truncate text-[var(--text-4)]">{post.about}</span> : null}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug text-[var(--text-1)] [overflow-wrap:anywhere]">{first ?? "Nothing written yet"}</h3>
          <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-[var(--text-2)] [overflow-wrap:anywhere]">{rest.join(" ")}</p>
        </div>

        {post.check && !posted ? (
          <p className="flex gap-2 rounded-[6px] bg-[var(--warning-50)] p-2.5 text-xs leading-relaxed text-[var(--text-1)]">
            <ExclamationTriangleIcon className="mt-px size-4 shrink-0 text-[var(--warning-500)]" aria-hidden />
            {post.check}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" leadingIcon={<ClipboardDocumentIcon className="size-4" />} loading={busy === "text"} onClick={run("text", () => actions.copyText(post.text, "Post"))}>
            Copy post
          </Button>
          {carousel ? (
            <Button size="sm" leadingIcon={<ArrowDownTrayIcon className="size-4" />} loading={busy === "image"} onClick={run("image", () => actions.downloadPdf(post))}>
              Carousel
            </Button>
          ) : (
            <Button size="sm" leadingIcon={<PhotoIcon className="size-4" />} loading={busy === "image"} onClick={run("image", () => actions.copyImage(post, 0))}>
              Copy image
            </Button>
          )}
          {draft && onSave ? (
            <Button variant="primary" size="sm" className="col-span-2" leadingIcon={<CheckIcon className="size-4" />} loading={busy === "save"} onClick={run("save", onSave)}>
              Save to planner
            </Button>
          ) : canShare ? (
            <Button variant="primary" size="sm" className="col-span-2" leadingIcon={<ShareIcon className="size-4" />} loading={busy === "go"} onClick={run("go", () => actions.share(post))}>
              Share
            </Button>
          ) : (
            <Button variant="primary" size="sm" className="col-span-2" loading={busy === "go"} onClick={run("go", () => actions.openLinkedIn(post))}>
              Open in LinkedIn
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between gap-1 border-t border-[var(--border-1)] pt-2">
          <Button variant="tertiary" size="xs" leadingIcon={<PencilSquareIcon className="size-4" />} onClick={onOpen}>
            Edit
          </Button>
          {onPosted ? (
            <Button variant="tertiary" size="xs" onClick={onPosted}>
              {posted ? "Not posted yet" : "Mark as posted"}
            </Button>
          ) : null}
          <Button variant="tertiary" size="xs" leadingIcon={<TrashIcon className="size-4" />} onClick={onDelete}>
            {draft ? "Discard" : "Delete"}
          </Button>
        </div>
      </div>
    </article>
  );
}
