import { AppShell } from "@/components/app-shell";
import { WorkBrain } from "@/components/dispatch/work-brain";

export const dynamic = "force-dynamic";
export default function WorkPage() {
  return (
    <AppShell title="Work intelligence">
      <WorkBrain />
    </AppShell>
  );
}
