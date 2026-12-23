"use client";

/**
 * Choosing a picture by looking at it (§451): every one this person can use, drawn with their own
 * headline and brand. The headline is fixed when the grid opens, or typing would redraw them all.
 */

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { scene, type SceneKind } from "@/lib/social/scenes";
import type { SocialArt } from "@/types/social";
import { ArtImage } from "./art-image";

export function PictureGrid({ art, kinds, artFor, forId, onPick }: { art: SocialArt; kinds: SceneKind[]; artFor: (kind: SceneKind) => SocialArt; forId: string; onPick: (kind: SceneKind) => void }) {
  const [shown] = useState(() => kinds.map((k) => (k === art.kind ? art : artFor(k))));
  // On a phone the grid opens below the image, so bring it up.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia("(max-width: 1023px)").matches) box.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div ref={box} className="grid scroll-mt-14 grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Pictures">
      {shown.map((a) => (
        <button key={a.kind} type="button" aria-pressed={a.kind === art.kind} onClick={() => onPick(a.kind)} className="group flex min-w-0 flex-col justify-start text-left">
          <span className={cn("block w-full overflow-hidden rounded-[6px] border-2 transition", a.kind === art.kind ? "border-[var(--brand-600)]" : "border-transparent group-hover:border-[var(--border-1)]")}>
            <ArtImage art={a} forId={forId} />
          </span>
          <span className="mt-1 block text-[11px] leading-tight text-[var(--text-3)]">{scene(a.kind).label}</span>
        </button>
      ))}
    </div>
  );
}
