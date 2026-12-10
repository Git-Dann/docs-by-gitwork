"use client";

/**
 * Settings → Integrations → Slack. Three flat sections, each saving what it holds:
 *
 *   - Slack connection: paste the app's credentials and verify them. Once verified it is a status
 *     row (Replace credentials / View manifest / Disconnect); the paste fields come back only for
 *     Replace.
 *   - Channels Foundry can read: ticked channels, with their own Save at the foot.
 *   - Where events post: one select per event, saved the moment it changes.
 *
 * Before this, the channel ticks and the routing selects only saved through "Save without
 * verifying" up in the credentials box, so changing them and pressing nothing lost them.
 */

import { useEffect, useMemo, useState } from "react";
import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { apiFetch, getIntegrations, saveIntegrations, type IntegrationsResponse } from "@/lib/api";
import { cn } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConfirmDialog } from "@/components/settings/documents/confirm-dialog";
import { useLeaveGuard } from "@/components/settings/documents/use-leave-guard";
import { SLACK_APP_MANIFEST_JSON } from "./slack-manifest";

const SLACK_ROUTE_EVENTS: { id: string; label: string; group: string }[] = [
  { id: "tasks.updates", label: "Daily PM updates", group: "Tasks" },
  { id: "pulse.scan_failed", label: "A scan failed", group: "Pulse" },
  { id: "pulse.monitor_drift", label: "A monitored project drifted", group: "Pulse" },
  { id: "study.report_ready", label: "A Study report is ready", group: "Study" },
  { id: "care.digest", label: "Hourly digest", group: "Care" },
  { id: "care.ticket_created", label: "New ticket", group: "Care" },
  { id: "care.waiting_too_long", label: "A customer has waited too long", group: "Care" },
  { id: "care.connector_failing", label: "A Care channel has stopped delivering", group: "Care" },
  { id: "docs.viewed_by_client", label: "A client viewed a document", group: "Docs" },
  { id: "docs.signed", label: "A document was signed", group: "Docs" },
];

interface SlackAvailableChannelRow {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
  memberCount: number;
}

type SavedChannel = { id: string; name: string };

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

export function SlackSections({
  config,
  onSaved,
  channelsOnly = false,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
  /** Slack added with "Add to Slack" (§273): no credentials to paste, only channels and routing. */
  channelsOnly?: boolean;
}) {
  const isConnected = channelsOnly || Boolean(config.slackBotTokenMasked);
  return (
    <>
      {channelsOnly ? null : <SlackConnectionSection config={config} onSaved={onSaved} />}
      {isConnected ? (
        <>
          <SlackChannelsSection config={config} onSaved={onSaved} />
          <SlackRoutingSection config={config} onSaved={onSaved} />
        </>
      ) : null}
    </>
  );
}

function SlackConnectionSection({
  config,
  onSaved,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const verified = Boolean(config.slackTeamId);
  const [replacing, setReplacing] = useState(false);
  const [showManifest, setShowManifest] = useState(false);
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [appId, setAppId] = useState("");
  const [busy, setBusy] = useState<null | "verify" | "save" | "disconnect">(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const showFields = !verified || replacing;
  const dirty = Boolean(token.trim() || secret.trim() || appId.trim());
  useLeaveGuard(dirty);

  function credentialsPayload(): Parameters<typeof saveIntegrations>[0] {
    const payload: Parameters<typeof saveIntegrations>[0] = {};
    if (token.trim()) payload.slackBotToken = token.trim();
    if (secret.trim()) payload.slackSigningSecret = secret.trim();
    if (appId.trim()) payload.slackAppId = appId.trim();
    return payload;
  }

  async function save(verify: boolean) {
    setBusy(verify ? "verify" : "save");
    try {
      await saveIntegrations({ ...credentialsPayload(), ...(verify ? { slackVerify: true } : {}) });
      onSaved(await getIntegrations());
      setToken("");
      setSecret("");
      setAppId("");
      setReplacing(false);
      toast.success(verify ? "Slack connected" : "Slack credentials saved");
    } catch (error) {
      // The server passes Slack's own error through (e.g. invalid_auth, missing_scope).
      toast.error(verify ? "Slack didn't accept those details" : "Couldn't save the Slack details", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy("disconnect");
    try {
      await saveIntegrations({ slackDisconnect: true });
      onSaved(await getIntegrations());
      setConfirmDisconnect(false);
      toast.success("Slack disconnected");
    } catch (error) {
      toast.error("Couldn't disconnect Slack", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsCard
      title="Slack connection"
      description="Foundry's Slack app posts updates and runs the buttons on its messages."
      right={
        verified ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-3)]">
            <span className="widget-status-dot widget-status-dot--success" />
            Connected
          </span>
        ) : null
      }
      bodyClassName="space-y-4"
    >
      {verified ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm text-[var(--text-2)]">
              Connected to <span className="font-medium text-[var(--text-1)]">{config.slackTeamName ?? config.slackTeamId}</span>
            </p>
            <p className="text-xs text-[var(--text-4)]">
              {config.lastSlackPostAt
                ? `Last posted ${new Date(config.lastSlackPostAt).toLocaleString("en-GB")}`
                : "Nothing posted yet"}
            </p>
            {!config.slackSigningSecretSet ? (
              <p className="flex items-center gap-1.5 text-xs text-[var(--text-2)]">
                <span className="widget-status-dot widget-status-dot--warning" />
                No signing secret, so buttons in Slack won&apos;t work.
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {!replacing ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => setReplacing(true)}>
                Replace credentials
              </Button>
            ) : null}
            <Button type="button" variant="tertiary" size="sm" aria-expanded={showManifest} onClick={() => setShowManifest((v) => !v)}>
              {showManifest ? "Hide manifest" : "View manifest"}
            </Button>
            <Button type="button" variant="tertiary" size="sm" onClick={() => setConfirmDisconnect(true)}>
              Disconnect
            </Button>
          </div>
        </div>
      ) : (
        <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-[var(--text-3)]">
          <li>
            In{" "}
            <a href="https://api.slack.com/apps" target="_blank" rel="noreferrer" className="text-[var(--brand-700)] hover:underline">
              api.slack.com/apps
            </a>
            , create the Foundry app from the{" "}
            <button type="button" className="text-[var(--brand-700)] hover:underline" onClick={() => setShowManifest((v) => !v)}>
              manifest
            </button>{" "}
            (or update the existing one).
          </li>
          <li>Install it to the workspace, then copy the bot token, signing secret and app ID.</li>
          <li>Paste them below and press Save &amp; verify.</li>
        </ol>
      )}

      {showManifest ? (
        <pre className="max-h-72 overflow-auto rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-2)]">
          {SLACK_APP_MANIFEST_JSON}
        </pre>
      ) : null}

      {showFields ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="app-field-label">Bot token</span>
              <input
                type="password"
                autoComplete="off"
                className="app-input font-mono text-base sm:text-sm"
                placeholder={config.slackBotTokenMasked ? "Paste a new token to replace" : "xoxb-…"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="app-field-label">Signing secret</span>
              <input
                type="password"
                autoComplete="off"
                className="app-input font-mono text-base sm:text-sm"
                placeholder={config.slackSigningSecretSet ? "Paste a new secret to replace" : "From Basic Information"}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5 md:col-span-2">
              <span className="app-field-label">App ID</span>
              <input
                type="text"
                className="app-input font-mono text-base sm:text-sm"
                placeholder={config.slackAppId ?? "A012ABCDEF"}
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={busy === "verify"}
              disabled={busy !== null || (!dirty && !config.slackBotTokenMasked)}
              onClick={() => void save(true)}
            >
              Save &amp; verify
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={busy === "save"}
              disabled={busy !== null || !dirty}
              onClick={() => void save(false)}
            >
              Save without checking
            </Button>
            {replacing ? (
              <Button
                type="button"
                variant="tertiary"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setReplacing(false);
                  setToken("");
                  setSecret("");
                  setAppId("");
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </>
      ) : null}

      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect Slack?"
        confirmLabel="Disconnect"
        busy={busy === "disconnect"}
        onClose={() => setConfirmDisconnect(false)}
        onConfirm={() => void disconnect()}
      >
        Foundry stops posting to Slack. The bot token, signing secret and channel list are cleared,
        so you&apos;ll need to paste them again to reconnect.
      </ConfirmDialog>
    </SettingsCard>
  );
}

function savedChannelIds(config: IntegrationsResponse) {
  const ids = new Set((config.slackChannels ?? []).map((c) => c.id));
  if (ids.size === 0 && config.slackSummaryChannelId) ids.add(config.slackSummaryChannelId);
  return ids;
}

function SlackChannelsSection({
  config,
  onSaved,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(() => savedChannelIds(config));
  const [available, setAvailable] = useState<SlackAvailableChannelRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelected(savedChannelIds(config));
  }, [config]);

  async function loadChannels() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<{ channels: SlackAvailableChannelRow[] }>("/api/integrations/slack/channels");
      setAvailable(res.channels);
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadChannels();
    // Reload when the token changes (a new connection), not on every config refresh.
  }, [config.slackBotTokenMasked]);

  const saved = savedChannelIds(config);
  const dirty = saved.size !== selected.size || Array.from(selected).some((id) => !saved.has(id));
  useLeaveGuard(dirty);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSave() {
    setSaving(true);
    try {
      // Names come from the live list where possible; a channel the bot can no longer see keeps
      // the name it was saved with.
      const nameFor = new Map<string, string>();
      for (const c of config.slackChannels ?? []) nameFor.set(c.id, c.name);
      for (const c of available ?? []) nameFor.set(c.id, c.name);
      const slackChannels: SavedChannel[] = Array.from(selected).map((id) => ({ id, name: nameFor.get(id) ?? id }));
      await saveIntegrations({ slackChannels });
      onSaved(await getIntegrations());
      toast.success("Channels saved");
    } catch (error) {
      toast.error("Couldn't save the channels", errorText(error));
    } finally {
      setSaving(false);
    }
  }

  const visible = (available ?? []).filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <SettingsCard
      title="Channels Foundry can read"
      description="For meeting summaries and Care context. Invite @foundry to a channel before ticking it."
      right={
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          onClick={() => void loadChannels()}
          disabled={loading}
          leadingIcon={<ArrowPathIcon className={cn("h-3.5 w-3.5", loading && "animate-spin")} />}
        >
          Refresh
        </Button>
      }
      bodyClassName="space-y-3"
    >
      {loadError ? (
        <p className="text-sm text-[var(--danger-500)]">Couldn&apos;t load channels from Slack. {loadError}</p>
      ) : available === null ? (
        <p className="text-sm text-[var(--text-4)]">Loading channels from Slack…</p>
      ) : (
        <>
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter channels"
            aria-label="Filter channels"
            className="app-input text-base sm:text-sm"
          />
          <div className="max-h-64 overflow-y-auto rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
            {visible.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-[var(--text-4)]">
                {available.length === 0 ? "The bot can't see any channels yet." : "No channels match."}
              </p>
            ) : (
              visible.map((ch) => (
                <label
                  key={ch.id}
                  className="flex cursor-pointer items-center gap-3 border-b border-[var(--border-3)] px-3 py-2 text-sm last:border-b-0 hover:bg-[var(--surface-1)]"
                >
                  <input type="checkbox" checked={selected.has(ch.id)} onChange={() => toggle(ch.id)} className="app-checkbox shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-[var(--text-1)]">
                      {ch.isPrivate ? "Private · " : "#"}
                      {ch.name}
                    </span>
                    {!ch.isMember ? <span className="ml-2 text-xs text-[var(--text-4)]">Bot not in channel</span> : null}
                  </span>
                  <span className="shrink-0 text-xs text-[var(--text-4)]">{ch.memberCount} members</span>
                </label>
              ))
            )}
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="primary" size="sm" loading={saving} disabled={!dirty} onClick={() => void handleSave()}>
          Save channels
        </Button>
        <span className="text-xs text-[var(--text-4)]">{selected.size} ticked</span>
      </div>
    </SettingsCard>
  );
}

function SlackRoutingSection({
  config,
  onSaved,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const [routes, setRoutes] = useState<Record<string, string>>(config.channelRoutes ?? {});
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    setRoutes(config.channelRoutes ?? {});
  }, [config.channelRoutes]);

  // Targets are the SAVED channels: an unsaved tick above isn't a channel Foundry can post to yet.
  const targets = config.slackChannels ?? [];
  const groups = useMemo(() => {
    const map = new Map<string, typeof SLACK_ROUTE_EVENTS>();
    for (const event of SLACK_ROUTE_EVENTS) {
      const list = map.get(event.group) ?? [];
      list.push(event);
      map.set(event.group, list);
    }
    return Array.from(map.entries());
  }, []);

  async function route(eventId: string, channelId: string) {
    const previous = routes;
    const next = { ...routes };
    if (channelId) next[eventId] = channelId;
    else delete next[eventId];
    setRoutes(next);
    setSavingId(eventId);
    try {
      await saveIntegrations({ channelRoutes: next });
      onSaved(await getIntegrations());
      toast.success("Saved");
    } catch (error) {
      setRoutes(previous);
      toast.error("Couldn't save that change", errorText(error));
    } finally {
      setSavingId(null);
    }
  }

  return (
    <SettingsCard
      title="Where events post"
      description="Events set to None skip Slack. Standups and the roll-up post to each client's own channel."
      bodyClassName="space-y-5"
    >
      {targets.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">Save at least one channel above, then choose where each event goes.</p>
      ) : (
        groups.map(([group, events]) => (
          <div key={group}>
            <h3 className="text-[13px] font-semibold text-[var(--text-2)]">{group}</h3>
            <ul className="mt-1 divide-y divide-[var(--border-3)]">
              {events.map((event) => (
                <li key={event.id} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <label htmlFor={`route-${event.id}`} className="text-sm text-[var(--text-2)]">
                    {event.label}
                  </label>
                  <select
                    id={`route-${event.id}`}
                    value={routes[event.id] ?? ""}
                    onChange={(e) => void route(event.id, e.target.value)}
                    disabled={savingId !== null}
                    className="app-select-compact w-full text-base sm:w-56 sm:text-sm"
                  >
                    <option value="">None</option>
                    {routes[event.id] && !targets.some((ch) => ch.id === routes[event.id]) ? (
                      <option value={routes[event.id]}>A channel no longer ticked</option>
                    ) : null}
                    {targets.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        #{ch.name}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </SettingsCard>
  );
}
