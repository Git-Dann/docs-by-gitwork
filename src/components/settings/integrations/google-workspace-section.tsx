"use client";

/**
 * Settings → Integrations → Google Workspace: the service-account key file Care uses (with
 * domain-wide delegation) to read shared Gmail inboxes, and the inbox it reads by default.
 * Once a key file is saved, the page shows that it's connected; the textarea only comes back
 * for "Replace key file".
 */

import { useEffect, useState } from "react";
import { getIntegrations, saveIntegrations, type IntegrationsResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";

export function GoogleWorkspaceSection({
  config,
  onSaved,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const isConfigured = config.googleServiceAccountJsonSet;
  const [replacing, setReplacing] = useState(false);
  const [json, setJson] = useState("");
  const [subjectEmail, setSubjectEmail] = useState(config.googleSubjectEmail ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSubjectEmail(config.googleSubjectEmail ?? "");
  }, [config.googleSubjectEmail]);

  const showKeyField = !isConfigured || replacing;
  const dirty = json.trim() !== "" || subjectEmail.trim() !== (config.googleSubjectEmail ?? "");

  async function handleSave() {
    if (json.trim()) {
      try {
        const parsed = JSON.parse(json) as Record<string, unknown>;
        if (parsed.type !== "service_account") {
          toast.error("That isn't a service-account key file", "Its \"type\" should be \"service_account\".");
          return;
        }
      } catch {
        toast.error("That isn't valid JSON", "Paste the whole key file from Google Cloud Console.");
        return;
      }
    }
    setSaving(true);
    try {
      if (json.trim()) await saveIntegrations({ googleServiceAccountJson: json.trim() });
      if (subjectEmail.trim()) await saveIntegrations({ googleSubjectEmail: subjectEmail.trim() });
      onSaved(await getIntegrations());
      setJson("");
      setReplacing(false);
      toast.success("Google Workspace saved");
    } catch (error) {
      toast.error("Couldn't save Google Workspace", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsCard
      title="Google Workspace"
      description="Lets Care read shared inboxes without each person signing in."
      right={
        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-3)]">
          <span className={isConfigured ? "widget-status-dot widget-status-dot--success" : "widget-status-dot widget-status-dot--warning"} />
          {isConfigured ? "Connected" : "Not connected"}
        </span>
      }
      bodyClassName="space-y-4"
    >
      {isConfigured && !replacing ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 break-words text-sm text-[var(--text-2)]">
            Connected
            {config.googleSubjectEmail ? (
              <>
                {" "}· reads <span className="font-medium text-[var(--text-1)]">{config.googleSubjectEmail}</span>
              </>
            ) : null}
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={() => setReplacing(true)}>
            Replace key file
          </Button>
        </div>
      ) : null}

      {showKeyField ? (
        <label className="block space-y-1.5">
          <span className="app-field-label">Service-account key file (JSON)</span>
          <textarea
            value={json}
            onChange={(e) => setJson(e.target.value)}
            rows={5}
            className="app-textarea font-mono text-xs leading-5"
            placeholder={'{\n  "type": "service_account",\n  "project_id": "…",\n  …\n}'}
            spellCheck={false}
          />
        </label>
      ) : null}

      <label className="block max-w-md space-y-1.5">
        <span className="app-field-label">Default inbox</span>
        <input
          type="email"
          value={subjectEmail}
          onChange={(e) => setSubjectEmail(e.target.value)}
          className="app-input text-base sm:text-sm"
          placeholder="support@gitwork.co.uk"
        />
        <span className="block text-xs text-[var(--text-4)]">Used when a Care Gmail channel doesn&apos;t name its own inbox.</span>
      </label>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" size="sm" loading={saving} disabled={!dirty} onClick={() => void handleSave()}>
          Save
        </Button>
        {replacing ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={() => {
              setReplacing(false);
              setJson("");
            }}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </SettingsCard>
  );
}
