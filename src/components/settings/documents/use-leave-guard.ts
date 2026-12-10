"use client";

import { useEffect } from "react";

/**
 * Ask before a tab is closed or reloaded while a form has unsaved edits. In-app moves (Cancel,
 * opening another editor) are the caller's to confirm; this covers the browser leaving the page.
 */
export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
