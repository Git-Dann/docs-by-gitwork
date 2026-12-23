"use client";

/**
 * Settings → Integrations → Outbound email: how Foundry sends document sends, Care replies and
 * notifications (`sendWorkspaceEmail` in src/server/email.ts reads these settings). "Foundry
 * server" is the default: the server's own mail account. Resend and SMTP send from the
 * workspace's own account instead.
 */

import { useEffect, useState } from "react";
import { getIntegrations, saveIntegrations, sendTestEmail, type IntegrationsResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { useLeaveGuard } from "@/components/settings/documents/use-leave-guard";

type EmailProvider = "NONE" | "RESEND" | "SMTP";

const PROVIDER_OPTIONS = [
  { value: "NONE", label: "Foundry server" },
  { value: "RESEND", label: "Resend" },
  { value: "SMTP", label: "SMTP" },
] as const;

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

export function EmailSection({
  config,
  onSaved,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const [provider, setProvider] = useState<EmailProvider>("NONE");
  const [apiKey, setApiKey] = useState("");
  const [fromAddress, setFromAddress] = useState("");
  const [fromName, setFromName] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setProvider(config.emailProvider ?? "NONE");
    setFromAddress(config.emailFromAddress ?? "");
    setFromName(config.emailFromName ?? "");
    setReplyTo(config.emailReplyTo ?? "");
    setSmtpHost(config.emailSmtpHost ?? "");
    setSmtpPort(config.emailSmtpPort ? String(config.emailSmtpPort) : "587");
    setSmtpUser(config.emailSmtpUser ?? "");
  }, [config]);

  const dirty =
    provider !== (config.emailProvider ?? "NONE") ||
    fromAddress !== (config.emailFromAddress ?? "") ||
    fromName !== (config.emailFromName ?? "") ||
    replyTo !== (config.emailReplyTo ?? "") ||
    smtpHost !== (config.emailSmtpHost ?? "") ||
    smtpPort !== (config.emailSmtpPort ? String(config.emailSmtpPort) : "587") ||
    smtpUser !== (config.emailSmtpUser ?? "") ||
    apiKey.trim() !== "" ||
    smtpPassword.trim() !== "";
  useLeaveGuard(dirty);

  async function handleSave() {
    setSaving(true);
    try {
      const payload: Parameters<typeof saveIntegrations>[0] = {
        emailProvider: provider === "NONE" ? null : provider,
      };
      if (apiKey.trim()) payload.emailApiKey = apiKey.trim();
      if (fromAddress.trim()) payload.emailFromAddress = fromAddress.trim();
      // Sent even when empty: both are optional, and emptying one is how you remove it (§469).
      payload.emailFromName = fromName.trim();
      payload.emailReplyTo = replyTo.trim();
      if (provider === "SMTP") {
        if (smtpHost.trim()) payload.emailSmtpHost = smtpHost.trim();
        const port = Number.parseInt(smtpPort, 10);
        if (Number.isFinite(port) && port > 0) payload.emailSmtpPort = port;
        if (smtpUser.trim()) payload.emailSmtpUser = smtpUser.trim();
        if (smtpPassword.trim()) payload.emailSmtpPassword = smtpPassword.trim();
      }
      await saveIntegrations(payload);
      onSaved(await getIntegrations());
      setApiKey("");
      setSmtpPassword("");
      toast.success("Email settings saved");
    } catch (error) {
      toast.error("Couldn't save the email settings", errorText(error));
    } finally {
      setSaving(false);
    }
  }

  // Sends through the SAVED settings, so it tests what customers will actually get.
  async function handleTest() {
    setTesting(true);
    try {
      const res = await sendTestEmail();
      toast.success("Test email sent", `Sent to ${res.to}. Check that inbox.`);
    } catch (error) {
      toast.error("The test email didn't send", errorText(error));
    } finally {
      setTesting(false);
    }
  }

  return (
    <SettingsCard
      title="Outbound email"
      description="How Foundry sends documents, Care replies and notifications."
      bodyClassName="space-y-5"
    >
      <div className="space-y-1.5">
        <span className="app-field-label">Send with</span>
        <Segmented label="Send with" options={PROVIDER_OPTIONS} value={provider} onChange={setProvider} />
        {provider === "NONE" ? (
          <p className="text-xs text-[var(--text-4)]">The default: mail goes out from Foundry&apos;s own account.</p>
        ) : null}
      </div>

      {provider !== "NONE" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="From address">
            <input type="email" value={fromAddress} onChange={(e) => setFromAddress(e.target.value)} placeholder="hello@gitwork.co.uk" className="app-input text-base sm:text-sm" />
          </Field>
          <Field label="From name">
            <input type="text" value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="Gitwork" className="app-input text-base sm:text-sm" />
          </Field>
          <Field label="Reply-to (optional)" className="sm:col-span-2">
            <input type="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder="The from address" className="app-input text-base sm:text-sm" />
          </Field>
        </div>
      ) : null}

      {provider === "RESEND" ? (
        <Field label="Resend API key" className="max-w-md">
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={config.emailApiKeyMasked ? "Paste a new key to replace" : "re_…"}
            className="app-input font-mono text-base sm:text-sm"
          />
        </Field>
      ) : null}

      {provider === "SMTP" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Server">
            <input type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.gmail.com" className="app-input text-base sm:text-sm" />
          </Field>
          <Field label="Port">
            <input type="number" inputMode="numeric" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="587" className="app-input text-base sm:text-sm" />
          </Field>
          <Field label="Username">
            <input type="text" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} className="app-input text-base sm:text-sm" />
          </Field>
          <Field label="Password">
            <input
              type="password"
              autoComplete="off"
              value={smtpPassword}
              onChange={(e) => setSmtpPassword(e.target.value)}
              placeholder={config.emailSmtpPasswordSet ? "Paste a new password to replace" : ""}
              className="app-input font-mono text-base sm:text-sm"
            />
          </Field>
          <p className="text-xs leading-5 text-[var(--text-4)] sm:col-span-2">
            Google Workspace: server smtp.gmail.com, port 465, your full address as the username and
            an app password. The from address must be that account or one of its aliases.
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" size="sm" loading={saving} disabled={!dirty || testing} onClick={() => void handleSave()}>
          Save email settings
        </Button>
        <Button type="button" variant="secondary" size="sm" loading={testing} disabled={saving || dirty} onClick={() => void handleTest()} title={dirty ? "Save first: the test uses the saved settings" : undefined}>
          Send test email
        </Button>
      </div>
    </SettingsCard>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block space-y-1.5 ${className ?? ""}`}>
      <span className="app-field-label">{label}</span>
      {children}
    </label>
  );
}
