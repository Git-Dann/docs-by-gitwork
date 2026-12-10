import { Suspense } from "react";
import { StarterList } from "@/components/starters/starter-list";

/** Starters' library. The title bar and HQ's header come from the (hq) layout (§286). */
export default function StartersPage() {
  return (
    <Suspense fallback={null}>
      <StarterList />
    </Suspense>
  );
}
