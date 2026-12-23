"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { apiFetch } from "@/lib/api";
import { formatDate } from "@/lib/format";

export interface AuditLogEntry {
  id: string;
  action: string;
  target: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  createdAt: string;
  actor: { id: string; name: string | null; email: string } | null;
}

interface AuditLogResponse {
  entries: AuditLogEntry[];
  nextCursor: string | null;
  /** Distinct actions present in the log (first page only). */
  actions?: Array<{ action: string; count: number }>;
}

/** Nicer wording for the few ids that don't read well when humanised. */
const ACTION_LABEL_OVERRIDES: Record<string, string> = {
  "settings.ai_provider.changed": "AI provider changed",
  "settings.ai_key.rotated": "AI key changed",
  "settings.external_key.rotated": "External key changed",
  // Shown in the business's OWN audit log too, so they can see what Gitwork changed.
  "platform.workspace.settings_changed": "Modules or AI keys changed by Gitwork",
  "integration.mcp.connected": "MCP connected",
  "integration.mcp.revoked": "MCP revoked",
  "integration.mcp.enabled": "MCP enabled",
  "integration.mcp.disabled": "MCP disabled",
};

/**
 * Turn any action id into readable text — "foreman.run.completed" → "Foreman run completed".
 * Used for the filter, and for any action the sentence table below doesn't know.
 */
export function actionLabel(action: string): string {
  const override = ACTION_LABEL_OVERRIDES[action];
  if (override) return override;
  const words = action.replace(/[._]/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The keys a `settings.ai_key.rotated` target names, in words. The target is "workspace.<field>";
 * the map is keyed by the field alone, so it never reads as `workspace.<secret>` to the
 * stored-secret sweep (src/server/__tests__/stored-secret.test.ts).
 */
const KEY_NAMES: Record<string, string> = {
  anthropicApiKey: "the Claude key",
  openaiApiKey: "the OpenAI key",
  geminiApiKey: "the Gemini key",
  externalApiKey: "the external API key",
};
const keyName = (target: string | null) => (target ? KEY_NAMES[target.replace(/^workspace\./, "")] : undefined);

/** What the actor did, as the end of a sentence ("Dan Lindsay connected an AI app through MCP"). */
const ACTION_PHRASES: Record<string, (target: string | null) => string> = {
  "settings.ai_provider.changed": () => "changed the AI provider",
  "settings.ai_key.rotated": (t) => `changed ${keyName(t) ?? "an AI key"}`,
  "settings.external_key.rotated": () => "changed the external API key",
  "settings.branding.updated": () => "updated the branding",
  "settings.defaults.updated": () => "updated the workspace defaults",
  "settings.pulse_pricing.updated": () => "updated Pulse pricing",
  "settings.pulse_embed.updated": () => "updated the Pulse embed",
  "settings.dispatch.updated": () => "updated Dispatch settings",
  "api_key.created": () => "created an API key",
  "api_key.revoked": () => "revoked an API key",
  "platform.workspace.settings_changed": () => "changed modules or AI keys (Gitwork)",
  "platform.workspace.created": () => "created the workspace",
  "integration.mcp.connected": () => "connected an AI app through MCP",
  "integration.mcp.revoked": () => "disconnected an AI app from MCP",
  "integration.mcp.enabled": () => "switched MCP on",
  "integration.mcp.disabled": () => "switched MCP off",
  "integration.google.connected": () => "connected Google",
  "integration.google.disconnected": () => "disconnected Google",
  "integration.slack.connected": () => "connected Slack",
  "integration.slack.disconnected": () => "disconnected Slack",
  "integration.email.configured": () => "set up email",
  "integrations.connection.connected": () => "connected an integration",
  "integrations.connection.disconnected": () => "disconnected an integration",
  "integrations.statuses.changed": () => "chose where a tool's statuses go",
  "integrations.push_address.created": () => "made an address for an automation to send work to",
  "integrations.connect_link.created": () => "made a link for a client to connect a tool",
  "team.member.invited": () => "invited a member",
  "team.member.role_changed": (t) => (t?.endsWith(":permissions") ? "changed a member's permissions" : "changed a member's role"),
  "team.member.removed": () => "removed a member",
  "team.member.archived": () => "archived a member",
  "team.member.restored": () => "restored a member",
  "team.member.reinstated": () => "reinstated a member",
  "team.member.purged": () => "deleted an archived member",
  "team.password.reset": () => "reset a password",
  "roles.matrix.updated": () => "changed what each role can do",
  "staff.record.archived": () => "archived a staff record",
  "staff.record.restored": () => "restored a staff record",
  "staff.record.deleted": () => "deleted a staff record",
  "staff.record.merged": () => "merged two staff records",
  "template.set_default": () => "set the default template",
  "template.duplicated": () => "duplicated a template",
  "client.bank.revealed": () => "viewed a client's bank details",
  "curator.run.completed": () => "ran the Curator",
  "curator.run.restored": () => "undid a Curator run",
  "curator.proposal.applied": () => "applied a Curator suggestion",
  "curator.proposal.dismissed": () => "dismissed a Curator suggestion",
  "foreman.run.completed": () => "ran Foreman",
  "workspace.data_exported": () => "exported the workspace",
  "workspace.deleted": () => "deleted the workspace",
};

export function actorName(entry: Pick<AuditLogEntry, "actor">): string {
  return entry.actor?.name || entry.actor?.email || "Foundry";
}

/** One readable line: who did what. Unknown actions fall back to "Name: Action label". */
export function summarise(entry: Pick<AuditLogEntry, "action" | "target" | "actor">): string {
  const phrase = ACTION_PHRASES[entry.action];
  const who = actorName(entry);
  return phrase ? `${who} ${phrase(entry.target)}` : `${who}: ${actionLabel(entry.action)}`;
}

/**
 * A target worth showing as a muted detail, or null. Opaque ids ("user:cm…", "oauthClient:…")
 * mean nothing to a reader and the key names are already in the sentence.
 */
export function targetDetail(target: string | null): string | null {
  if (!target) return null;
  if (keyName(target)) return null;
  if (/^[A-Za-z_]+:[A-Za-z0-9_-]{8,}(:[a-z]+)?$/.test(target)) return null;
  return target;
}

function humanKey(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._]/g, " ").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "none";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (typeof value === "string" || typeof value === "number") return String(value);
  const json = JSON.stringify(value);
  return json.length > 120 ? `${json.slice(0, 117)}…` : json;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Before/after as "Field: old → new" lines. Nested values fall back to (shortened) JSON. */
export function describeChanges(before: unknown, after: unknown): string[] {
  const hasBefore = before !== null && before !== undefined;
  const hasAfter = after !== null && after !== undefined;
  if (!hasBefore && !hasAfter) return [];

  if ((isPlainObject(before) || !hasBefore) && (isPlainObject(after) || !hasAfter)) {
    const b = (hasBefore ? before : {}) as Record<string, unknown>;
    const a = (hasAfter ? after : {}) as Record<string, unknown>;
    const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)]));
    const lines: string[] = [];
    for (const key of keys) {
      const inB = key in b;
      const inA = key in a;
      if (inB && inA && JSON.stringify(b[key]) === JSON.stringify(a[key])) continue;
      if (inB && inA) lines.push(`${humanKey(key)}: ${formatValue(b[key])} → ${formatValue(a[key])}`);
      else if (inA) lines.push(`${humanKey(key)}: ${formatValue(a[key])}`);
      else lines.push(`${humanKey(key)}: ${formatValue(b[key])} → none`);
    }
    return lines;
  }

  if (hasBefore && hasAfter) return [`${formatValue(before)} → ${formatValue(after)}`];
  return [hasAfter ? formatValue(after) : `${formatValue(before)} → none`];
}

/**
 * A run of consecutive identical events, shown as one row.
 *
 * DISPLAY ONLY — the underlying rows are untouched. This is an append-only
 * audit log, so nothing is merged or dropped at the source; a repeated event
 * (e.g. the Claude connector re-authorising 15×) is just presented once with a
 * count and a time span so it can't bury everything else in the feed.
 */
interface EntryGroup {
  key: string;
  entries: AuditLogEntry[];
  /** Most recent entry — the one whose detail we render. */
  latest: AuditLogEntry;
}

/** Group runs of consecutive entries sharing action + target + actor. */
function collapseEntries(entries: AuditLogEntry[]): EntryGroup[] {
  const groups: EntryGroup[] = [];
  for (const entry of entries) {
    const signature = `${entry.action}|${entry.target ?? ""}|${entry.actor?.id ?? "system"}`;
    const previous = groups[groups.length - 1];
    // Only collapse an unbroken run, so the feed stays chronologically honest —
    // a different event in between starts a new group.
    if (previous && previous.key === signature) {
      previous.entries.push(entry);
    } else {
      groups.push({ key: signature, entries: [entry], latest: entry });
    }
  }
  return groups;
}

export function AuditLogSection() {
  const { error: toastError } = useToast();
  const [filter, setFilter] = useState("");
  // Pages already loaded via "Load more" — the log was previously capped at the
  // first 50 rows with no way to reach older entries.
  const [extraPages, setExtraPages] = useState<AuditLogEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = useQuery({
    queryKey: ["audit-log", filter],
    queryFn: async (): Promise<AuditLogResponse> => {
      const url = filter ? `/api/audit-log?action=${encodeURIComponent(filter)}` : "/api/audit-log";
      const res = await apiFetch<AuditLogResponse>(url);
      // A fresh first page resets any accumulated pages.
      setExtraPages([]);
      setCursor(res.nextCursor);
      return res;
    },
  });

  const entries = [...(query.data?.entries ?? []), ...extraPages];
  const actionOptions = query.data?.actions ?? [];

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ cursor });
      if (filter) params.set("action", filter);
      const res = await apiFetch<AuditLogResponse>(`/api/audit-log?${params.toString()}`);
      setExtraPages((current) => [...current, ...res.entries]);
      setCursor(res.nextCursor);
    } catch (e) {
      toastError("Couldn't load older entries", e instanceof Error ? e.message : undefined);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <SettingsCard
      title="Activity"
      description="Changes to settings, keys, members and connections. Nothing here can be edited."
      right={
        <>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="app-select-compact w-auto max-w-[11rem] sm:max-w-xs"
            aria-label="Show"
          >
            <option value="">Everything</option>
            {actionOptions.map((option) => (
              <option key={option.action} value={option.action}>
                {actionLabel(option.action)} ({option.count})
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void query.refetch()}
            loading={query.isFetching}
            leadingIcon={<ArrowPathIcon className="h-4 w-4" />}
          >
            Refresh
          </Button>
        </>
      }
    >
      {query.isLoading ? (
        <p className="text-sm text-[var(--text-3)]">Loading activity…</p>
      ) : query.isError ? (
        <p className="text-sm text-[var(--danger-500)]">
          Couldn&apos;t load the activity{query.error instanceof Error ? `: ${query.error.message}` : ""}.
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">
          Nothing recorded yet. Changing a key, a member&apos;s role or a connection shows up here.
        </p>
      ) : (
        <>
          <ol className="divide-y divide-[var(--border-3)]">
            {collapseEntries(entries).map((group) => {
              const entry = group.latest;
              const repeatCount = group.entries.length;
              const oldest = group.entries[repeatCount - 1];
              const changes = describeChanges(entry.before, entry.after);
              const detail = targetDetail(entry.target);
              return (
                <li key={entry.id} className="grid gap-1 py-3 first:pt-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4">
                  <div className="min-w-0">
                    <p className="text-sm text-[var(--text-1)]">
                      {summarise(entry)}
                      {repeatCount > 1 ? <span className="text-[var(--text-3)]"> ({repeatCount} times)</span> : null}
                    </p>
                    {changes.map((line) => (
                      <p key={line} className="mt-0.5 break-words text-xs text-[var(--text-3)]">
                        {line}
                      </p>
                    ))}
                    {detail ? <p className="mt-0.5 truncate text-xs text-[var(--text-4)]">{detail}</p> : null}
                  </div>
                  <div className="text-xs text-[var(--text-3)] sm:text-right">
                    <p>{formatDate(entry.createdAt)}</p>
                    {repeatCount > 1 ? <p className="mt-0.5">since {formatDate(oldest.createdAt)}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-1 flex items-center justify-between gap-3 border-t border-[var(--border-3)] pt-3">
            <span className="text-xs text-[var(--text-3)]">
              {entries.length} {entries.length === 1 ? "entry" : "entries"}
            </span>
            {cursor ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadMore()} loading={loadingMore}>
                Load more
              </Button>
            ) : (
              <span className="text-xs text-[var(--text-3)]">That&apos;s everything</span>
            )}
          </div>
        </>
      )}
    </SettingsCard>
  );
}
