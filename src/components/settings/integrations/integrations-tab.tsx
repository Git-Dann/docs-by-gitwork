"use client";

/**
 * Settings → Integrations: the AI provider, Google Workspace, Slack (the connected app, then
 * webhooks for other Slack workspaces) and outbound email. One integrations read feeds every
 * section; each section saves its own part and says so with a toast.
 *
 * The "Branded share domain" section (`custom-hostname-section.tsx`) is deliberately not
 * rendered: its instructions are for Vercel, which is retired, and following them breaks share
 * links. It needs a VPS-side domain flow before it comes back.
 */

import { useCallback, useEffect, useState } from "react";
import { getIntegrations, type IntegrationsResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { AiProviderSection } from "./ai-provider-section";
import { EmailSection } from "./email-section";
import { GoogleWorkspaceSection } from "./google-workspace-section";
import { SlackSections } from "./slack-section";
import { SlackWebhooksSection } from "./slack-webhooks-section";

export function IntegrationsTab() {
  const [config, setConfig] = useState<IntegrationsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setConfig(await getIntegrations());
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error && error.message ? error.message : "Please try again.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!config) {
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

  return (
    <div className="space-y-6">
      <AiProviderSection config={config} onSaved={setConfig} />
      <GoogleWorkspaceSection config={config} onSaved={setConfig} />
      <SlackSections config={config} onSaved={setConfig} />
      <SlackWebhooksSection />
      <EmailSection config={config} onSaved={setConfig} />
    </div>
  );
}
