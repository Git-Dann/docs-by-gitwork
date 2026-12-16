"use client";

/**
 * The Portal client page's Integrations card (CLAUDE.md §193, docs/jira-sync-plan.md): connect the
 * client's own Jira through a link they open, then watch the sync. Admin+ only; the API enforces it.
 * Beside Projects it FILLS the row height Projects sets and scrolls inside, so it can never grow the
 * row (§129.1, §193.1).
 */

import { useState } from "react";
import { ArrowPathIcon, LinkIcon } from "@heroicons/react/24/outline";
import { cn, formatRelative } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { Pager } from "@/components/ui/pager";
import { useToast } from "@/components/ui/toast";
import { useClientIntegrations, useCreateJiraConnectLink, useDisconnectIntegration, useSyncIntegration } from "@/hooks/use-integrations";
import type { IntegrationConnectionDTO, IntegrationStatusId } from "@/types/integrations";

const MONO = { fontFamily: "var(--font-mono)" } as const;
/** Same page size as Projects beside it, through the shared Pager. */
const INTEGRATIONS_PAGE_SIZE = 5;

const STATUS: Record<IntegrationStatusId, { label: string; tone: string; dot: string }> = {
  PENDING: { label: "Waiting for the client", tone: "text-[var(--warning-500)]", dot: "bg-[var(--warning-500)]" },
  CONNECTED: { label: "Connected", tone: "text-[var(--success-500)]", dot: "bg-[var(--success-500)]" },
  NEEDS_RECONNECT: { label: "Needs reconnecting", tone: "text-[var(--danger-500)]", dot: "bg-[var(--danger-500)]" },
  DISCONNECTED: { label: "Disconnected", tone: "text-[var(--text-4)]", dot: "bg-[var(--text-4)]" },
};

function syncSummary(c: IntegrationConnectionDTO): string {
  if (c.syncing) return "Syncing now…";
  if (!c.lastSyncedAt) return c.status === "CONNECTED" ? "First sync starting" : "Not synced yet";
  const s = c.lastSyncStats;
  const parts = [`Synced ${formatRelative(c.lastSyncedAt)}`];
  if (s) {
    if (s.created) parts.push(`${s.created} new`);
    if (s.updated) parts.push(`${s.updated} updated`);
    if (s.partial) parts.push("more to come");
  }
  return parts.join(" · ");
}

function ConnectLinkBox({ url, onCopied }: { url: string; onCopied: () => void }) {
  return (
    <div className="mt-3 rounded-[8px] border border-[var(--border-1)] bg-[var(--surface-1)] p-3">
      <p className="text-[12px] text-[var(--text-3)]">
        Send this to the client&apos;s Jira admin. They approve access and pick their project; it takes a couple of minutes.
        It works for 14 days.
      </p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input readOnly value={url} className="app-input min-w-0 flex-1 px-3 text-[12px]" aria-label="Connect link" onFocus={(e) => e.currentTarget.select()} />
        <Button
          type="button"
          variant="secondary"
          size="xs"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(onCopied, () => undefined);
          }}
        >
          Copy link
        </Button>
      </div>
    </div>
  );
}

function JiraRow({ slug, c, onNewLink, newLinkPending }: { slug: string; c: IntegrationConnectionDTO; onNewLink: () => void; newLinkPending: boolean }) {
  const sync = useSyncIntegration(slug);
  const disconnect = useDisconnectIntegration(slug);
  const { success, error } = useToast();
  const st = STATUS[c.status];

  return (
    <li className="grid gap-3 px-4 py-3.5 @2xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] @2xl:items-center" data-integration-row>
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-[14px] font-medium text-[var(--text-1)]">
          Jira
          {c.scopeName ? (
            <span className="truncate text-[var(--text-2)]" title={c.scopeName}>
              · {c.scopeName}
              {c.scopeKey ? <span className="text-[var(--text-4)]"> ({c.scopeKey})</span> : null}
            </span>
          ) : null}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-4)]">
          <span className={cn("inline-flex items-center gap-1.5 uppercase tracking-[0.08em]", st.tone)} style={MONO}>
            <span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} aria-hidden />
            {st.label}
          </span>
          {c.siteUrl ? (
            <a href={c.siteUrl} target="_blank" rel="noreferrer" className="truncate hover:underline">
              {c.siteName ?? c.siteUrl}
            </a>
          ) : null}
          {c.connectedByName ? <span>approved by {c.connectedByName}</span> : null}
        </p>
      </div>
      <div className="min-w-0 text-[12px] text-[var(--text-3)]">
        <p>{syncSummary(c)}</p>
        {c.linkedCount ? <p className="text-[var(--text-4)]">{c.linkedCount} tasks linked</p> : null}
        {c.lastSyncError ? (
          <p className="mt-1 text-[var(--danger-500)]" title={c.lastSyncError}>
            {c.lastSyncError.length > 140 ? `${c.lastSyncError.slice(0, 140)}…` : c.lastSyncError}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 @2xl:justify-end">
        {c.status === "CONNECTED" ? (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            loading={sync.isPending}
            disabled={c.syncing}
            leadingIcon={<ArrowPathIcon className="h-3.5 w-3.5" />}
            onClick={() =>
              sync.mutate(c.id, {
                onSuccess: (r) => success("Jira synced", `${r.stats.created} new, ${r.stats.updated} updated`),
                onError: (e) => error("Couldn't sync Jira", e instanceof Error ? e.message : undefined),
              })
            }
          >
            Sync now
          </Button>
        ) : null}
        <Button type="button" variant="secondary" size="xs" loading={newLinkPending} leadingIcon={<LinkIcon className="h-3.5 w-3.5" />} onClick={onNewLink}>
          {c.status === "CONNECTED" ? "Reconnect link" : "New link"}
        </Button>
        {c.status !== "DISCONNECTED" ? (
          <Button
            type="button"
            variant="tertiary"
            size="xs"
            loading={disconnect.isPending}
            onClick={() => {
              if (!window.confirm("Disconnect Jira? Syncing stops. Tasks already on the board stay, and reconnecting later won't duplicate them.")) return;
              disconnect.mutate(c.id, { onError: (e) => error("Couldn't disconnect", e instanceof Error ? e.message : undefined) });
            }}
          >
            Disconnect
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function ClientIntegrationsCard({ number, slug }: { number: string; slug: string }) {
  const q = useClientIntegrations(slug);
  const create = useCreateJiraConnectLink(slug);
  const { success, error } = useToast();
  const [link, setLink] = useState<string | null>(null);
  const connections = q.data?.connections ?? [];
  const jira = connections.find((c) => c.provider === "JIRA") ?? null;
  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.max(0, Math.ceil(connections.length / INTEGRATIONS_PAGE_SIZE) - 1));

  function newLink() {
    create.mutate(undefined, {
      onSuccess: (r) => setLink(r.connectUrl),
      onError: (e) => error("Couldn't make a connect link", e instanceof Error ? e.message : undefined),
    });
  }

  return (
    <section className="widget-card @container flex h-full min-h-0 flex-col" data-integrations-card aria-label="Integrations">
      <div className="widget-header">
        <span className="widget-header__label">
          {/* No number inside Edit client (§394), where it isn't one of the page's cards. */}
          {number ? (
            <>
              <span className="widget-header__label--number">{number}</span>
              {" // INTEGRATIONS"}
            </>
          ) : (
            "INTEGRATIONS"
          )}
        </span>
        {!jira && q.data ? (
          <Button type="button" variant="secondary" size="xs" loading={create.isPending} disabled={!q.data.jiraConfigured} onClick={newLink}>
            Connect Jira
          </Button>
        ) : null}
      </div>

      {q.isPending ? (
        <div className="p-4">
          <Skeleton className="h-12 w-full" />
        </div>
      ) : q.isError ? (
        <p className="px-4 py-5 text-sm text-[var(--text-3)]">
          Couldn&apos;t load integrations just now.{" "}
          <button type="button" onClick={() => void q.refetch()} className="app-button app-button-hyperlink">
            Try again
          </button>
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" data-pair-body>
          {connections.length ? (
            <>
              <ul className="divide-y divide-[var(--border-1)]">
                {connections.slice(current * INTEGRATIONS_PAGE_SIZE, (current + 1) * INTEGRATIONS_PAGE_SIZE).map((c) =>
                  // One row component per provider; Jira is the only one so far.
                  c.provider === "JIRA" ? <JiraRow key={c.id} slug={slug} c={c} onNewLink={newLink} newLinkPending={create.isPending} /> : null,
                )}
              </ul>
              {connections.length > INTEGRATIONS_PAGE_SIZE ? (
                <div className="border-t border-[var(--border-1)] px-4 py-1.5">
                  <Pager page={current} pageSize={INTEGRATIONS_PAGE_SIZE} total={connections.length} onPage={setPage} label="Integration pages" />
                </div>
              ) : null}
            </>
          ) : (
            <p className="px-4 py-5 text-sm text-[var(--text-3)]">
              {q.data.jiraConfigured
                ? "Connect the client's own Jira and their issues appear on this board, kept up to date."
                : "Jira isn't set up on this server yet: the Atlassian app's keys are missing."}
            </p>
          )}
          {link ? (
            <div className="px-4 pb-4">
              <ConnectLinkBox url={link} onCopied={() => success("Link copied")} />
            </div>
          ) : null}
        </div>
      )}

      {/* Pinned to the foot, like the Projects footnote beside it, so the two cards end level. */}
      {q.data?.jiraConfigured ? (
        <p className="mt-auto border-t border-[var(--border-1)] px-4 py-2.5 text-[11px] text-[var(--text-4)]">
          Connected tools sync every 5 minutes. When both sides change the same thing, the client&apos;s tool wins.
        </p>
      ) : null}
    </section>
  );
}
