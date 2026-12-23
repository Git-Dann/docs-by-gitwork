"use client";

/**
 * One social image on screen (§444): the real PNG, drawn when it first scrolls into view and again
 * a moment after its words change. Being the real file, it can also be dragged out or right-clicked
 * and saved like any picture.
 */

import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { cn } from "@/lib/format";
import type { SocialArt } from "@/types/social";
import { plainHead } from "./draw";
import { pngOf } from "./kit";

export function ArtImage({ art, page = 1, pages = 1, forId, className }: { art: SocialArt; page?: number; pages?: number; forId: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const words = JSON.stringify(art);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const drawn = url !== null;
  useEffect(() => {
    if (!near) return;
    let live = true;
    // The first draw is at once; later ones wait for a pause in typing.
    const t = setTimeout(
      () => {
        pngOf(JSON.parse(words) as SocialArt, page, pages, forId)
          .then((b) => {
            if (!live) return;
            setFailed(false);
            setUrl(URL.createObjectURL(b));
          })
          .catch(() => live && setFailed(true));
      },
      drawn ? 220 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `drawn` only sets the delay; redrawing because it changed would draw everything twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, words, page, pages, forId]);

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  return (
    <div ref={box} className={cn("relative aspect-[4/5] w-full overflow-hidden bg-[var(--surface-2)]", className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a blob made in this browser
        <img src={url} alt={plainHead(art.head) || "Post image"} className="absolute inset-0 size-full object-cover" />
      ) : failed ? (
        <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-[var(--text-3)]">This image couldn&apos;t be drawn. Reload to try again.</p>
      ) : (
        <Skeleton className="absolute inset-0 rounded-none bg-[var(--surface-2)]" />
      )}
    </div>
  );
}
