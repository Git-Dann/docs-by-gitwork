import { Suspense } from "react";
import { Recordings } from "@/components/recordings/recordings";

/**
 * Recordings (§449): what you've recorded on the Foundry OS phone app, private to you. Reached from
 * HQ's cards and ⌘K. No module permission: /api/recordings only ever returns the caller's own.
 * Internal only (INTERNAL_ONLY_PREFIXES in module-gate.ts). The header comes from the (hq) layout.
 */
export default function RecordingsPage() {
  return (
    <Suspense fallback={null}>
      <Recordings />
    </Suspense>
  );
}
