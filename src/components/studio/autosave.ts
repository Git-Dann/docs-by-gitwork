"use client";

import { useEffect, useRef } from "react";
import { useToast } from "@/components/ui/toast";

/**
 * Keeps a Studio design in the browser between visits. When it can't (the browser's storage is
 * full, usually from large pictures) it says so once, because the design would be gone on reload
 * and nothing showed it (§469). It says so again only after a save has worked in between.
 */
export function useAutosave(key: string, value: unknown, ready: boolean) {
  const toast = useToast();
  const warned = useRef(false);
  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      warned.current = false;
    } catch {
      if (warned.current) return;
      warned.current = true;
      toast.error("This design isn't being kept", "Your browser's storage is full. Save it in Foundry, or use smaller pictures, before you leave this page.");
    }
  }, [key, value, ready, toast]);
}

/** Lets the same file be picked again: a browser says nothing when the choice hasn't changed. */
export function pickedFile(e: React.ChangeEvent<HTMLInputElement>): File | null {
  const file = e.target.files?.[0] ?? null;
  e.target.value = "";
  return file;
}
