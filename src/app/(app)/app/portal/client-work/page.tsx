import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { ClientWork } from "@/components/client-work/client-work";

export const dynamic = "force-dynamic";
export default function ClientWorkPage() {
  return (
    <AppShell title="Client work" subtitle="What's late, stuck or waiting, across every client.">
      <Suspense>
        <ClientWork />
      </Suspense>
    </AppShell>
  );
}
