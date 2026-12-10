import { AppShell } from "@/components/app-shell";
import { DemoConfigurator } from "@/components/studio/demo-builder";

// The demo builder — a separate Settings → Labs tool, split out of the Studio mode bar (Dec 2026)
// so Studio stays focused on brand assets. Reached at /app/studio/demo; gated by the `studio`
// module prefix like the rest of /app/studio.
export default function StudioDemoPage() {
  return (
    <AppShell title="Demo builder" subtitle="Configure the white-labelled sales demos served at /demo.">
      <div className="h-full min-h-0 overflow-auto">
        <DemoConfigurator />
      </div>
    </AppShell>
  );
}
