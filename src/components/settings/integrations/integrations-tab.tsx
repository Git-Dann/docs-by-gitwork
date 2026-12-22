"use client";

/**
 * Settings → Integrations: the AI provider, Google Workspace, Slack (the connected app, then
 * webhooks for other Slack workspaces) and outbound email. One integrations read feeds every
 * section; each section saves its own part and says so with a toast.
 *
 * A business other than Gitwork gets the Connections page instead (§424, connections-page.tsx):
 * one card per service, then these same sections under "Advanced". Gitwork's layout below is
 * unchanged, control for control. Until we know which it is, nothing is drawn, so a business never
 * sees Gitwork's layout flash first; if that read fails, the layout below is shown, as before.
 *
 * The "Branded share domain" section (`custom-hostname-section.tsx`) is deliberately not
 * rendered: its instructions are for Vercel, which is retired, and following them breaks share
 * links. It needs a VPS-side domain flow before it comes back.
 */

import { useCallback, useEffect, useState } from "react";
import { getIntegrations, type IntegrationsResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { getConnectedServices, type ConnectedServicesResponse } from "@/lib/connected-services-api";
import { ConnectionsPage } from "@/components/settings/connections/connections-page";
import { AiProviderSection } from "./ai-provider-section";
import { EmailSection } from "./email-section";
import { GoogleWorkspaceSection } from "./google-workspace-section";
import { SlackSections } from "./slack-section";
import { SlackWebhooksSection } from "./slack-webhooks-section";

export function IntegrationsTab() {
  const [config, setConfig] = useState<IntegrationsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [services, setServices] = useState<ConnectedServicesResponse | null>(null);
  const [servicesSettled, setServicesSettled] = useState(false);

  const load = useCallback(async () => {
    try {
      setConfig(await getIntegrations());
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error && error.message ? error.message : "Please try again.");
    }
  }, []);

  const loadServices = useCallback(() => {
    getConnectedServices()
      .then(setServices)
      .catch(() => {})
      .finally(() => setServicesSettled(true));
  }, []);

  const refreshServices = useCallback(() => {
    loadServices();
    void load();
  }, [load, loadServices]);

  useEffect(() => {
    void load();
    loadServices();
  }, [load, loadServices]);

  if (!config || !servicesSettled) {
    return loadError ? (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-[var(--danger-500)]">Couldn&apos;t load integrations. {loadError}</p>
        <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-[var(--text-4)]">Loading…</p>
    );
  }

  // A business: the Connections page (§424). Gitwork never gets here (isGitwork, and no extras).
  if (services && !services.isGitwork && services.extras) {
    return (
      <ConnectionsPage
        config={config}
        onSaved={setConfig}
        services={{ ...services, extras: services.extras }}
        onChanged={refreshServices}
      />
    );
  }

  return (
    <div className="space-y-6">
      <AiProviderSection config={config} onSaved={setConfig} />
      <GoogleWorkspaceSection config={config} onSaved={setConfig} />
      {/* Slack: Gitwork's pasted app, or a business's channels once it has added Slack. */}
      {!services || services.isGitwork ? (
        <SlackSections config={config} onSaved={setConfig} />
      ) : services.slack.connected ? (
        <SlackSections config={config} onSaved={setConfig} channelsOnly={services.slack.viaFoundryApp} />
      ) : null}
      <SlackWebhooksSection />
      <EmailSection config={config} onSaved={setConfig} />
    </div>
  );
}
