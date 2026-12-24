"use client";

/**
 * The photo on a profile, or initials. Initials also stand in for a picture that doesn't load, so
 * the page never shows the browser's broken-image mark where someone's face should be.
 */
import { useEffect, useRef, useState } from "react";
import { AVATAR_INITIALS, initialsFrom } from "@/lib/avatar";

export function ProfilePhoto({ src, name, className, textClass }: { src: string | null; name: string; className: string; textClass: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement | null>(null);
  // On a server-rendered page the picture can fail before React is listening for it.
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(src);
  }, [src]);
  return src && src !== AVATAR_INITIALS && failed !== src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={ref} src={src} alt="" onError={() => setFailed(src)} className={`${className} bg-[var(--surface-1)] object-cover`} />
  ) : (
    <span aria-hidden className={`${className} flex items-center justify-center bg-[var(--brand-50)] text-[var(--brand-700)] ${textClass}`} style={{ fontFamily: "var(--font-display)" }}>
      {initialsFrom(name)}
    </span>
  );
}
