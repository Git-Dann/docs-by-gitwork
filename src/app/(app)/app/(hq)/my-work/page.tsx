import { Suspense } from "react";
import { MyWork } from "@/components/my-work/my-work";

/**
 * My work (§282): your own to-dos, private to you. No sidebar item: reached from HQ's cards, the
 * Desk drawer and ⌘K. No module permission: /api/my-work only ever returns the caller's own
 * rows. Internal only (INTERNAL_ONLY_PREFIXES in module-gate.ts). The title bar and header come
 * from the (hq) layout (§286).
 */
export default function MyWorkPage() {
  return (
    <Suspense fallback={null}>
      <MyWork />
    </Suspense>
  );
}
