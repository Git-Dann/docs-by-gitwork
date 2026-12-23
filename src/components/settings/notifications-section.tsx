"use client";

import { Fragment, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/format";
import { SettingsCard } from "@/components/settings/settings-card";
import { SavedIndicator } from "@/components/settings/saved-indicator";
import { useWebPush } from "@/hooks/use-web-push";
import { DEFAULT_EVENT_ROUTING } from "@/server/notification-events";
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationPreferences,
} from "@/hooks/use-notification-preferences";

/**
 * Settings → Notifications: only what actually works.
 *
 * Verified against src/server/notifications.ts (Dec 2026), the dispatcher delivers a person's
 * notifications in-app, by browser push and to the Foundry app on their phone. So those are the
 * only controls here. Hidden, with their storage and API left in place for when they're wired:
 *   - Email: the dispatcher has no email sender.
 *   - Slack: posts once to a workspace channel (Workspace.channelRoutes); a person's Slack
 *     switch and Slack ticks are never read.
 *   - The Push master switch: `resolveUserChannels` reads only `inAppEnabled` + `events`, so
 *     push is controlled per event and per device ("Push on this device"), not by a master.
 *   - Digest cadence and quiet hours: stored, never read.
 * Ticking an event only changes the channel ticked; hidden channels in its routing are kept.
 */
const CHANNELS: { id: NotificationChannel; label: string }[] = [
  { id: "inApp", label: "In-app" },
  { id: "push", label: "Push" },
];

const EVENT_GROUPS: { module: string; events: { id: NotificationEvent; label: string; description: string }[] }[] = [
  {
    module: "Pulse",
    events: [
      {
        id: "pulse.scan_failed",
        label: "Scan failed",
        description: "A health scan finished with failing checks.",
      },
      {
        id: "pulse.monitor_drift",
        label: "Monitor drift",
        description: "A monitored project's health score dropped past the alert threshold.",
      },
    ],
  },
  {
    module: "Study",
    events: [
      {
        id: "study.report_ready",
        label: "Report ready",
        description: "A research study finished and the report is ready to review.",
      },
    ],
  },
  {
    module: "Care",
    events: [
      {
        id: "care.ticket_created",
        label: "New ticket",
        description: "A new support ticket landed in your queue.",
      },
      {
        id: "care.waiting_too_long",
        label: "A customer has waited too long",
        description: "One of your clients has an unanswered message older than a day. Once per client, not once an hour.",
      },
      {
        id: "care.connector_failing",
        label: "A channel has stopped delivering",
        description: "A client's mailbox or channel has failed twice running, so their queue will look quiet whether or not it is.",
      },
    ],
  },
  {
    module: "Docs",
    events: [
      {
        id: "docs.viewed_by_client",
        label: "Viewed by client",
        description: "A shared document was opened by a client.",
      },
      {
        id: "docs.signed",
        label: "Signed",
        description: "A client signed a document.",
      },
      {
        id: "docs.accepted",
        label: "Accepted",
        description: "A client accepted a shared document in-page.",
      },
      {
        id: "docs.declined",
        label: "Declined",
        description: "A client declined a shared document in-page.",
      },
    ],
  },
  {
    module: "Tasks",
    events: [
      { id: "tasks.assigned", label: "Assigned", description: "You were assigned a task." },
      {
        id: "tasks.status_changed",
        label: "Status changed",
        description: "A task you're on moved to a new column.",
      },
      { id: "tasks.commented", label: "Commented", description: "A new comment on a task you're on." },
      { id: "tasks.mentioned", label: "Mentioned", description: "You were @mentioned in a task comment." },
      {
        id: "tasks.blocker_response",
        label: "Blocker answered",
        description: "A client replied to a blocker you flagged.",
      },
      {
        id: "tasks.client_request",
        label: "Client request",
        description: "A client sent a request from their wiki.",
      },
      {
        id: "wiki.board_activity",
        label: "Client plan changes",
        description: "A client renamed or moved a release, or tidied their Board. One a day per client.",
      },
      {
        id: "tasks.client_feedback",
        label: "Client feedback",
        description: "A client left feedback on a card on their Board, or approved it or asked for changes.",
      },
    ],
  },
  {
    module: "Backstage",
    events: [
      {
        id: "backstage.leave_submitted",
        label: "Leave submitted",
        description: "A teammate requested leave (approvers).",
      },
      {
        id: "backstage.leave_decided",
        label: "Leave decided",
        description: "Your leave request was approved or rejected.",
      },
      {
        id: "backstage.expense_submitted",
        label: "Expense submitted",
        description: "A teammate submitted an expense (approvers).",
      },
      {
        id: "backstage.expense_decided",
        label: "Expense decided",
        description: "Your expense was reviewed.",
      },
    ],
  },
  {
    module: "Scribe",
    events: [
      {
        id: "meetings.notes_ready",
        label: "Notes ready",
        description: "AI meeting notes finished for a client you're on.",
      },
    ],
  },
  {
    module: "Portal",
    events: [
      {
        id: "clients.onboarded",
        label: "Client onboarded",
        description: "A new client completed onboarding.",
      },
      {
        id: "clients.feed_failing",
        label: "Client feed failing",
        description: "Data Foundry pulls for a client, such as course requests, stopped arriving.",
      },
      {
        id: "clients.monitor_alert",
        label: "Uptime monitor alert",
        description: "A client's monitored service went down or came back, or monitoring stopped checking.",
      },
      {
        id: "wiki.request_mention",
        label: "Mentioned on a request",
        description: "You were @mentioned in a reply on a client's wiki request.",
      },
    ],
  },
  {
    module: "Team",
    events: [
      {
        id: "team.message",
        label: "Message to you",
        description: "A teammate sent you a message. It also goes to the Foundry app on your phone.",
      },
      {
        id: "team.member_added",
        label: "Member added",
        description: "A new teammate was added to the workspace.",
      },
    ],
  },
];

/** Used when the browser can't list its time zones (Intl.supportedValuesOf is recent). */
const FALLBACK_TIMEZONES = ["Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Asia/Singapore", "Australia/Sydney"];

function allTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: "timeZone") => string[] };
  try {
    const zones = intl.supportedValuesOf?.("timeZone");
    if (zones?.length) return zones;
  } catch {
    // Fall through to the short list.
  }
  return FALLBACK_TIMEZONES;
}

function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** An event's channels: the person's own choice, else the default the dispatcher uses. */
function routingFor(prefs: NotificationPreferences, event: NotificationEvent): NotificationChannel[] {
  return prefs.events[event] ?? DEFAULT_EVENT_ROUTING[event] ?? ["inApp"];
}

export function NotificationsSection() {
  const prefsQuery = useNotificationPreferences();
  const prefs = prefsQuery.data;

  if (prefsQuery.isError) {
    return <p className="text-sm text-[var(--danger-500)]">Couldn&apos;t load your notification settings. Reload to try again.</p>;
  }
  if (!prefs) {
    return <p className="text-sm text-[var(--text-3)]">Loading your notification settings…</p>;
  }

  return (
    <div className="proposal-form-theme space-y-6">
      <ChannelsSection prefs={prefs} />
      <EventsSection prefs={prefs} />
      <TimeZoneSection prefs={prefs} />
    </div>
  );
}

/** One setting on a hairline: what it is on the left, its control on the right. */
function SettingRow({
  title,
  detail,
  detailTone = "muted",
  control,
}: {
  title: string;
  detail: React.ReactNode;
  detailTone?: "muted" | "success" | "warning";
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[var(--border-3)] py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--text-1)]">{title}</p>
        <p
          className={cn(
            "mt-0.5 text-[13px]",
            detailTone === "success"
              ? "text-[var(--success-text)]"
              : detailTone === "warning"
                ? "text-[var(--warning-text)]"
                : "text-[var(--text-3)]",
          )}
        >
          {detail}
        </p>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function ChannelsSection({ prefs }: { prefs: NotificationPreferences }) {
  const save = useUpdateNotificationPreferences();
  return (
    <SettingsCard title="Where they reach you" right={<SavedIndicator mutation={save} />}>
      <SettingRow
        title="In-app"
        detail="The bell and your inbox in Foundry."
        control={
          <Switch
            checked={prefs.inAppEnabled}
            label="In-app notifications"
            onChange={(next) => save.mutate({ inAppEnabled: next })}
          />
        }
      />
      <PushDeviceRow />
      <PhoneRow />
    </SettingsCard>
  );
}

function EventsSection({ prefs }: { prefs: NotificationPreferences }) {
  const save = useUpdateNotificationPreferences();

  function toggle(event: NotificationEvent, channel: NotificationChannel) {
    const current = routingFor(prefs, event);
    const next = current.includes(channel) ? current.filter((c) => c !== channel) : [...current, channel];
    save.mutate({ events: { ...prefs.events, [event]: next } });
  }

  return (
    <SettingsCard
      title="What you hear about"
      description="Tick where each one reaches you. Push needs push turned on for this device."
      right={<SavedIndicator mutation={save} />}
    >
      <div className="app-table-shell">
        <div className="overflow-x-auto">
          <table className="app-table text-sm">
            <thead>
              <tr>
                <th scope="col" className="text-left">Event</th>
                {CHANNELS.map((channel) => (
                  <th key={channel.id} scope="col" className="w-20 text-center">
                    {channel.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {EVENT_GROUPS.map((group, i) => (
                <Fragment key={group.module}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={1 + CHANNELS.length}
                      className={cn(
                        "bg-[var(--surface-1)] px-4 py-2 text-left text-xs font-semibold text-[var(--text-2)]",
                        i > 0 && "border-t border-[var(--border-3)]",
                      )}
                    >
                      {group.module}
                    </th>
                  </tr>
                  {group.events.map((event) => {
                    const selected = routingFor(prefs, event.id);
                    return (
                      <tr key={event.id}>
                        <td>
                          <p className="font-medium text-[var(--text-1)]">{event.label}</p>
                          <p className="mt-0.5 text-xs text-[var(--text-3)]">{event.description}</p>
                        </td>
                        {CHANNELS.map((channel) => {
                          // The in-app switch above mutes the whole bell, so its ticks do nothing while it's off.
                          const off = channel.id === "inApp" && !prefs.inAppEnabled;
                          return (
                            <td key={channel.id} className="text-center">
                              <input
                                type="checkbox"
                                className="app-checkbox"
                                checked={selected.includes(channel.id)}
                                disabled={off}
                                title={off ? "In-app is off" : undefined}
                                onChange={() => toggle(event.id, channel.id)}
                                aria-label={`${channel.label}: ${event.label}`}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </SettingsCard>
  );
}

function TimeZoneSection({ prefs }: { prefs: NotificationPreferences }) {
  const save = useUpdateNotificationPreferences();
  const device = useMemo(deviceTimeZone, []);
  const zones = useMemo(() => {
    const list = allTimeZones();
    return prefs.timezone && !list.includes(prefs.timezone) ? [prefs.timezone, ...list] : list;
  }, [prefs.timezone]);

  return (
    <SettingsCard
      title="Time zone"
      description="Dispatch gives you times in this zone."
      right={<SavedIndicator mutation={save} />}
    >
      <label className="block max-w-sm space-y-1.5">
        <span className="app-field-label">Your time zone</span>
        <select
          value={prefs.timezone ?? ""}
          onChange={(event) => save.mutate({ timezone: event.target.value || null })}
          className="app-select w-full"
        >
          <option value="">{device ? `Automatic (${device.replace(/_/g, " ")})` : "Automatic"}</option>
          {zones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </label>
    </SettingsCard>
  );
}

/**
 * Browser push for THIS browser (native Web Push, no third party): registers the service worker
 * and PushManager subscription. Hidden unless the server has VAPID keys and the browser supports
 * push. This, plus the Push ticks, is what turns push on; there is no master switch.
 */
function PushDeviceRow() {
  const { supported, enabled, permission, subscribed, loading, busy, subscribe, unsubscribe } = useWebPush();

  // Nothing to show until we know the server is push-enabled and the browser can do it.
  if (loading || !enabled || !supported) return null;

  const blocked = permission === "denied";

  return (
    <SettingRow
      title="Push on this device"
      detail={
        blocked
          ? "Your browser is blocking notifications. Allow them for this site, then try again."
          : subscribed
            ? "On. Notifications arrive here even when Foundry is closed."
            : "Off. Turn it on to get the events ticked Push below."
      }
      detailTone={blocked ? "warning" : "muted"}
      control={
        <Button
          type="button"
          variant={subscribed ? "secondary" : "primary"}
          size="sm"
          disabled={blocked}
          loading={busy}
          onClick={() => (subscribed ? void unsubscribe() : void subscribe())}
        >
          {subscribed ? "Turn off" : "Turn on"}
        </Button>
      }
    />
  );
}

/**
 * The Foundry app on a phone, and a way to prove a push actually arrives.
 *
 * A separate channel from browser push: `push` is this browser, `mobile` is the app. Only
 * `team.message` routes to `mobile` (src/server/notification-events.ts), and the page has no
 * control that adds it to anything else, so the copy says exactly that. The test reports WHICH
 * thing went wrong, because from the handset an unconfigured server, an unregistered device, a
 * dead token and an Apple rejection all look identical: nothing happens.
 */
function PhoneRow() {
  const [state, setState] = useState<{ busy: boolean; detail: string | null; ok: boolean | null }>({
    busy: false,
    detail: null,
    ok: null,
  });

  async function sendTest() {
    setState({ busy: true, detail: null, ok: null });
    try {
      const res = await fetch("/api/notifications/test-push", { method: "POST" });
      const data = (await res.json()) as { outcome?: string; detail?: string };
      setState({
        busy: false,
        detail: data.detail ?? "No response from the server.",
        ok: data.outcome === "sent",
      });
    } catch {
      setState({ busy: false, detail: "Couldn't reach the server.", ok: false });
    }
  }

  return (
    <SettingRow
      title="Foundry app on your phone"
      detail={state.detail ?? "Messages a teammate sends you go to the app. Sign in to the app to get them."}
      detailTone={state.ok === null ? "muted" : state.ok ? "success" : "warning"}
      control={
        <Button type="button" variant="secondary" size="sm" loading={state.busy} onClick={() => void sendTest()}>
          Send a test
        </Button>
      }
    />
  );
}
