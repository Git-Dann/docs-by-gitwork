"use client";

/**
 * Settings → Integrations → Other Slack workspaces (webhooks).
 *
 * The second way document events reach Slack: an incoming-webhook URL with a per-event filter.
 * It's for a Slack workspace Foundry's app isn't connected to (a client's, say); the connected
 * workspace uses "Where events post" above. The add form stays folded behind "Add webhook".
 * URLs are masked in the list so they don't leak in screenshots.
 */

import { useEffect, useState } from "react";
import { PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConfirmDialog } from "@/components/settings/documents/confirm-dialog";

interface SlackWebhookSubscriptionRecord {
  id: string;
  label: string;
  webhookUrlPreview: string;
  eventKinds: string[];
  enabled: boolean;
  createdAt: string;
}

const NOTIFY_EVENTS = [
  { id: "DOC_SHARED", label: "Share link made" },
  { id: "DOC_VIEWED", label: "Viewed by a visitor" },
  { id: "DOC_SENT", label: "Sent for signature" },
  { id: "DOC_SIGNED", label: "Someone signed" },
  { id: "DOC_COMPLETED", label: "Fully signed" },
  { id: "DOC_DECLINED", label: "Signing declined" },
  { id: "COMMENT_ADDED", label: "New comment" },
] as const;

const DEFAULT_EVENTS = ["DOC_SIGNED", "DOC_COMPLETED"];

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

export function SlackWebhooksSection() {
  const toast = useToast();
  const [subs, setSubs] = useState<SlackWebhookSubscriptionRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: string; action: "toggle" | "delete" } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SlackWebhookSubscriptionRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newEvents, setNewEvents] = useState<string[]>(DEFAULT_EVENTS);

  async function reload() {
    try {
      const res = await apiFetch<{ subscriptions: SlackWebhookSubscriptionRecord[] }>("/api/settings/slack-webhooks");
      setSubs(res.subscriptions);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorText(error));
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  function resetForm() {
    setAdding(false);
    setNewLabel("");
    setNewUrl("");
    setNewEvents(DEFAULT_EVENTS);
  }

  async function handleCreate() {
    setCreating(true);
    try {
      await apiFetch("/api/settings/slack-webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newLabel.trim(), webhookUrl: newUrl.trim(), eventKinds: newEvents }),
      });
      await reload();
      resetForm();
      toast.success("Webhook added");
    } catch (error) {
      toast.error("Couldn't add the webhook", errorText(error));
    } finally {
      setCreating(false);
    }
  }

  async function handleToggle(sub: SlackWebhookSubscriptionRecord, enabled: boolean) {
    setBusy({ id: sub.id, action: "toggle" });
    try {
      await apiFetch(`/api/settings/slack-webhooks/${sub.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      await reload();
      toast.success(enabled ? `“${sub.label}” turned on` : `“${sub.label}” turned off`);
    } catch (error) {
      toast.error("Couldn't change the webhook", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(sub: SlackWebhookSubscriptionRecord) {
    setBusy({ id: sub.id, action: "delete" });
    try {
      await apiFetch(`/api/settings/slack-webhooks/${sub.id}`, { method: "DELETE" });
      setConfirmDelete(null);
      await reload();
      toast.success(`“${sub.label}” deleted`);
    } catch (error) {
      toast.error("Couldn't delete the webhook", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  const canCreate = newLabel.trim().length > 0 && newUrl.trim().length > 0 && newEvents.length > 0;

  return (
    <SettingsCard
      title="Other Slack workspaces (webhooks)"
      description="Post document events to a Slack the app above isn't in."
      right={
        !adding ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leadingIcon={<PlusIcon className="h-4 w-4" />}
            onClick={() => setAdding(true)}
          >
            Add webhook
          </Button>
        ) : null
      }
      bodyClassName="space-y-4"
    >
      {loadError ? (
        <p className="text-sm text-[var(--danger-500)]">Couldn&apos;t load webhooks. {loadError}</p>
      ) : subs === null ? (
        <p className="text-sm text-[var(--text-4)]">Loading…</p>
      ) : subs.length === 0 && !adding ? (
        <p className="text-sm text-[var(--text-3)]">None yet.</p>
      ) : subs.length > 0 ? (
        <ul className="divide-y divide-[var(--border-3)] rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
          {subs.map((sub) => {
            const events = NOTIFY_EVENTS.filter((e) => sub.eventKinds.includes(e.id)).map((e) => e.label);
            return (
              <li key={sub.id} className="flex items-start gap-3 px-4 py-3">
                <Switch
                  checked={sub.enabled}
                  onChange={(next) => void handleToggle(sub, next)}
                  label={`Send “${sub.label}”`}
                  disabled={busy?.id === sub.id}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[var(--text-1)]">{sub.label}</p>
                  <p className="mt-0.5 break-all font-mono text-[11px] text-[var(--text-4)]">{sub.webhookUrlPreview}</p>
                  <p className="mt-1 text-xs text-[var(--text-3)]">
                    {events.length > 0 ? events.join(" · ") : "No events ticked, so it never posts."}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="tertiary"
                  size="icon-sm"
                  aria-label={`Delete “${sub.label}”`}
                  disabled={busy?.id === sub.id}
                  onClick={() => setConfirmDelete(sub)}
                >
                  <TrashIcon className="h-4 w-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {adding ? (
        <div className="space-y-4 border-t border-[var(--border-2)] pt-4">
          <p className="text-sm text-[var(--text-3)]">
            Make an{" "}
            <a
              href="https://api.slack.com/messaging/webhooks"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--brand-700)] hover:underline"
            >
              incoming webhook
            </a>{" "}
            in that Slack, then paste its URL here.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="app-field-label">Name</span>
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Acme #proposals"
                className="app-input text-base sm:text-sm"
                maxLength={120}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="app-field-label">Webhook URL</span>
              <input
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/…"
                className="app-input font-mono text-base sm:text-sm"
                maxLength={2000}
                type="url"
              />
            </label>
          </div>
          <fieldset>
            <legend className="app-field-label">Post when</legend>
            <div className="mt-1.5 grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
              {NOTIFY_EVENTS.map((e) => (
                <label key={e.id} className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-2)]">
                  <input
                    type="checkbox"
                    className="app-checkbox shrink-0"
                    checked={newEvents.includes(e.id)}
                    onChange={() =>
                      setNewEvents((prev) => (prev.includes(e.id) ? prev.filter((x) => x !== e.id) : [...prev, e.id]))
                    }
                  />
                  {e.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" size="sm" loading={creating} disabled={!canCreate} onClick={() => void handleCreate()}>
              Add webhook
            </Button>
            <Button type="button" variant="secondary" size="sm" disabled={creating} onClick={resetForm}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete this webhook?"
        confirmLabel="Delete"
        busy={busy?.action === "delete"}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && void handleDelete(confirmDelete)}
      >
        &ldquo;{confirmDelete?.label}&rdquo; stops posting to Slack.
      </ConfirmDialog>
    </SettingsCard>
  );
}
