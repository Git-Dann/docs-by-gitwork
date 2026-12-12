/**
 * Dispatch's icon, in one place. Every Dispatch surface (the panel, "Ask Dispatch", "Draft with
 * Dispatch", the header button) draws this, so swapping Dispatch's look is a one-line change here.
 * Other AI features in Foundry keep their own icons on purpose: this one means "Dispatch".
 */

import { SparklesIcon } from "@heroicons/react/24/outline";
import type { ComponentProps } from "react";
import { cn } from "@/lib/format";

/** The glyph itself. Size and colour come from `className`, like any heroicon. */
export function DispatchIcon(props: ComponentProps<typeof SparklesIcon>) {
  return <SparklesIcon aria-hidden {...props} />;
}

/** The glyph on Dispatch's brand square (the panel header, avatar-sized marks). */
export function DispatchMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn("flex shrink-0 items-center justify-center rounded-[8px] bg-[var(--brand-700)] text-white", className)}
    >
      <DispatchIcon style={{ width: size * 0.57, height: size * 0.57 }} />
    </span>
  );
}
