"use client";

/**
 * `/demo/hq`: Foundry HQ as an admin sees it, from the real `AppOverview` fed by the demo
 * interceptor. The demo's own session is a developer (that's `/demo/dev`), so this page
 * seeds the account query with a Super Admin before HQ mounts. It is a cache seed, not a
 * session: nothing here can reach the server.
 */

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AppOverview } from "@/components/app-overview";
import { HqHeader, greetingPart, type HqPlace } from "@/components/dashboard/hq-header";
import { DemoShell } from "@/components/demo/demo-shell";
import { DEMO_HQ_PLACES } from "@/components/demo/demo-hq-places";

const DEMO_ADMIN = {
  id: "demo-admin",
  email: "sam@gitwork.co.uk",
  name: "Sam Carter",
  avatarUrl: "",
  role: "SUPER_ADMIN",
  // Empty = unrestricted, as for a real Super Admin.
  permissions: [] as string[],
  showDevRates: false,
};

function SeedAdmin({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [ready] = useState(() => {
    qc.setQueryData(["account", "me"], DEMO_ADMIN);
    return true;
  });
  return ready ? <>{children}</> : null;
}

/**
 * HQ's header as the real (hq) layout draws it (§286): date, greeting and the place cards. The
 * demo used to render AppOverview without it, so its HQ didn't look like the live one (§354).
 */
export function DemoHqHeader({ active }: { active: HqPlace }) {
  return (
    <div className="mb-5">
      <HqHeader active={active} places={DEMO_HQ_PLACES} title={`${greetingPart()}, ${DEMO_ADMIN.name.split(" ")[0]}`} />
    </div>
  );
}

export function DemoHq() {
  return (
    <DemoShell active="Foundry HQ" title="Foundry HQ" subtitle="Your workspace at a glance">
      <SeedAdmin>
        <DemoHqHeader active="dashboard" />
        <AppOverview />
      </SeedAdmin>
    </DemoShell>
  );
}
