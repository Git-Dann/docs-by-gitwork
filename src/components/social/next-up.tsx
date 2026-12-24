"use client";

/** The one post to deal with next (§451), big enough to read in full, with everything it needs. */

import { useState } from "react";
import { ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, CheckIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, PencilSquareIcon, PhotoIcon, ShareIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { dueWords } from "@/lib/social/dates";
import type { SocialPostDTO } from "@/types/social";
import { ArtImage } from "./art-image";
import { pagesOf, type PostActions } from "./post-actions";

export function NextUp({
  post,
  today,
  forId,
  actions,
  canShare,
  onOpen,
  onGo,
  onPosted,
}: {
  post: SocialPostDTO;
  today: string;
  forId: string;
  actions: PostActions;
  canShare: boolean;
  onOpen: () => void;
  onGo: () => void;
  onPosted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const pages = pagesOf(post);
  const carousel = pages.length > 1;
  const due = dueWords(post.date, today);
  const [first, ...rest] = post.text.split("\n");
  const image = async () => {
    setBusy(true);
    await (carousel ? actions.downloadPdf(post) : actions.copyImage(post, 0));
    setBusy(false);
  };

  return (
    <section className="widget-card" aria-label="Up next">
      <div className="widget-header">
        <span className="widget-header-label">01 // UP NEXT</span>
        <span className={cn("widget-header-right", due.state === "today" && "!text-[var(--brand-700)]", due.state === "late" && "!text-[var(--warning-text)]")}>{due.label}</span>
      </div>
      <div className="grid gap-4 p-4 sm:p-5 md:gap-5 md:grid-cols-[260px_minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-7">
        <div className="relative mx-auto w-full max-w-[200px] self-start md:max-w-none">
          <button type="button" onClick={onOpen} aria-label="Open this post" className="block w-full overflow-hidden rounded-[10px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-600)]">
            <ArtImage art={pages[0]} page={1} pages={pages.length} forId={forId} />
          </button>
          {carousel ? <span className="pointer-events-none absolute right-2 top-2 rounded-[6px] bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{pages.length} pages</span> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {/* A long post scrolls in place, so the buttons are always where you left them. On a phone
              it is cut short instead, so they are on the first screen; Edit has all of it. */}
          <div tabIndex={0} role="group" aria-label="The post" className="min-h-0 flex-1 [overflow-wrap:anywhere] md:max-h-[300px] md:overflow-y-auto md:pb-8 md:pr-2 md:[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]">
            <h2 className="text-lg font-semibold leading-snug text-[var(--text-1)]">{first}</h2>
            <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm leading-relaxed text-[var(--text-2)] md:line-clamp-none">{rest.join("\n").trim()}</p>
          </div>
          {post.check ? (
            <p className="flex gap-2 rounded-[6px] bg-[var(--warning-50)] p-2.5 text-xs leading-relaxed text-[var(--text-1)]">
              <ExclamationTriangleIcon className="mt-px size-4 shrink-0 text-[var(--warning-text)]" aria-hidden />
              {post.check}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2 max-[359px]:grid-cols-1 sm:flex sm:flex-wrap sm:items-center">
            <Button
              variant="primary"
              className="col-span-full"
              leadingIcon={canShare ? <ShareIcon className="size-4" /> : <ArrowTopRightOnSquareIcon className="size-4" />}
              onClick={onGo}
            >
              {canShare ? "Share" : "Open in LinkedIn"}
            </Button>
            <Button leadingIcon={<ClipboardDocumentIcon className="size-4" />} onClick={() => actions.copyText(post.text, "Post")}>
              Copy post
            </Button>
            <Button leadingIcon={carousel ? <ArrowDownTrayIcon className="size-4" /> : <PhotoIcon className="size-4" />} loading={busy} onClick={() => void image()}>
              {carousel ? "Carousel" : "Copy image"}
            </Button>
            {/* These two wrap together, never one alone on a line. */}
            <div className="contents sm:flex sm:gap-1">
              <Button variant="tertiary" className="sm:!px-2" leadingIcon={<PencilSquareIcon className="size-4" />} onClick={onOpen}>
                Edit
              </Button>
              <Button variant="tertiary" className="sm:!px-2" leadingIcon={<CheckIcon className="size-4" />} onClick={onPosted}>
                Mark as posted
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
