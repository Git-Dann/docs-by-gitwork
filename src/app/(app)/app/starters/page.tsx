import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { StarterList } from "@/components/starters/starter-list";
import { HqPlacesNav } from "@/components/dashboard/hq-header";

export default function StartersPage() {
  return (
    <AppShell
      title="Starters"
      subtitle="Gitwork's Prompt→Production library — reusable prompts, skills, plugins and kits."
    >
      <HqPlacesNav active="starters" />
      <Suspense fallback={null}>
        <StarterList />
      </Suspense>
    </AppShell>
  );
}
