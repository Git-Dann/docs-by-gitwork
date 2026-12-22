"use client";

/**
 * Settings → Connections for a business other than Gitwork (CLAUDE.md §424). It replaces the
 * stacked Integrations sections for a business: one card per service (connection-cards.tsx), then
 * the technical options under "Advanced" (the full AI provider list, Slack channels and routing
 * once Slack is added, Slack webhooks, the business's own email sender, a Google service account).
 *
 * Gitwork never sees this page: `IntegrationsTab` keeps its own layout, control for control.
 * The custom share hostname stays hidden here as it is there: its instructions are for Vercel,
 * which is retired (see integrations-tab.tsx).
 */

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import type { IntegrationsResponse } from "@/lib/api";
import type { ConnectedServicesResponse } from "@/lib/connected-services-api";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConnectionCards } from "./connection-cards";
import { AiProviderSection } from "@/components/settings/integrations/ai-provider-section";
import { EmailSection } from "@/components/settings/integrations/email-section";
import { GoogleWorkspaceSection } from "@/components/settings/integrations/google-workspace-section";
import { SlackSections } from "@/components/settings/integrations/slack-section";
import { SlackWebhooksSection } from "@/components/settings/integrations/slack-webhooks-section";

/** What came back from a connect round trip (?slack_connected=1, ?google_error=…). */
export function useReturnNotice(): { tone: "ok" | "error"; text: string } | null {
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const error = q.get("slack_error") ?? q.get("google_error");
    if (error) setNotice({ tone: "error", text: error });
    else if (q.get("slack_connected")) setNotice({ tone: "ok", text: "Slack is connected." });
    else if (q.get("google_connected")) setNotice({ tone: "ok", text: "Google is connected." });
  }, []);
  return notice;
}

export function ReturnNotice({ notice }: { notice: { tone: "ok" | "error"; text: string } | null }) {
  if (!notice) return null;
  return (
    <p
      role={notice.tone === "error" ? "alert" : "status"}
      className={
        notice.tone === "error"
          ? "rounded-[6px] border border-[var(--danger-200)] bg-[var(--danger-50)] px-3 py-2 text-xs text-[var(--danger-700)]"
          : "rounded-[6px] border border-[var(--border-2)] bg-[var(--success-50)] px-3 py-2 text-xs text-[var(--text-1)]"
      }
    >
      {notice.text}
    </p>
  );
}

export function ConnectionsPage({
  config,
  onSaved,
  services,
  onChanged,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
  services: ConnectedServicesResponse & { extras: NonNullable<ConnectedServicesResponse["extras"]> };
  onChanged: () => void;
}) {
  const notice = useReturnNotice();
  const [advanced, setAdvanced] = useState(false);
  const emailRef = useRef<HTMLDivElement>(null);

  // A link to #connection-email (the welcome page's Email button) opens Advanced at the sender.
  useEffect(() => {
    if (window.location.hash === "#connection-email") openEmail();
  }, []);

  function openEmail() {
    setAdvanced(true);
    window.setTimeout(() => emailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        title="Connections"
        description="Connect the services your business already uses. Foundry only ever uses them for your business."
        bodyClassName="space-y-4"
      >
        <ReturnNotice notice={notice} />
        <ConnectionCards services={services} extras={services.extras} onChanged={onChanged} onOpenEmail={openEmail} />
      </SettingsCard>

      <section aria-labelledby="connections-advanced">
        <button
          type="button"
          id="connections-advanced"
          aria-expanded={advanced}
          aria-controls="connections-advanced-body"
          onClick={() => setAdvanced((v) => !v)}
          className="flex w-full items-center justify-between gap-3 border-b border-[var(--border-2)] pb-3 text-left"
        >
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-[var(--text-1)]">Advanced</span>
            <span className="mt-0.5 block text-[13px] leading-5 text-[var(--text-3)]">
              Every AI provider and model, Slack channels and webhooks, your own email sender.
            </span>
          </span>
          <ChevronDownIcon className={advanced ? "h-4 w-4 shrink-0 rotate-180 text-[var(--text-3)] transition" : "h-4 w-4 shrink-0 text-[var(--text-3)] transition"} aria-hidden />
        </button>
        {advanced ? (
          <div id="connections-advanced-body" className="space-y-6 pt-5">
            <AiProviderSection config={config} onSaved={onSaved} />
            {services.slack.connected ? (
              <SlackSections config={config} onSaved={onSaved} channelsOnly={services.slack.viaFoundryApp} />
            ) : null}
            <SlackWebhooksSection />
            <div ref={emailRef} className="scroll-mt-20">
              <EmailSection config={config} onSaved={onSaved} />
            </div>
            <GoogleWorkspaceSection config={config} onSaved={onSaved} />
          </div>
        ) : null}
      </section>
    </div>
  );
}
