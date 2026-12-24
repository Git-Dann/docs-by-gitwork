"use client";

/**
 * The Integrations card, on the Portal client page and in Edit client (CLAUDE.md §193, §394,
 * §445): the client's tools feeding this board. Admin+ only; the API enforces it. Beside Projects
 * it FILLS the row height Projects sets and scrolls inside, so it can never grow the row (§129.1,
 * §193.1); on its own or on a phone it stops at 420px and scrolls too. A tool shows by its own logo and what it is connected to; nothing here is written
 * for one tool.
 */

import { useState } from "react";
import Link from "next/link";
import { ArrowPathIcon, PlusIcon } from "@heroicons/react/24/outline";
import { cn, formatRelative } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { Pager } from "@/components/ui/pager";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { AddIntegrationDialog } from "@/components/integrations/add-integration-dialog";
import { IntegrationPeopleDialog } from "@/components/integrations/integration-people-dialog";
import { IntegrationColumnsDialog } from "@/components/integrations/integration-columns-dialog";
import { IntegrationReviewsDialog } from "@/components/integrations/integration-reviews-dialog";
import { IntegrationStatusesDialog } from "@/components/integrations/integration-statuses-dialog";
import { ProviderMark } from "@/components/integrations/provider-mark";
import { useAddIntegration, useClientIntegrations, useDisconnectIntegration, useIntegrationSending, useRemoveIntegration, useSyncIntegration } from "@/hooks/use-integrations";
import { isCollector, isPush, providerInfo, usesConnectLink, type IntegrationProviderId } from "@/lib/integrations/providers";
import type { IntegrationConnectionDTO, IntegrationStatusId, IntegrationSyncStats } from "@/types/integrations";

const MONO = { fontFamily: "var(--font-mono)" } as const;
/** Same page size as Projects beside it, through the shared Pager. */
const INTEGRATIONS_PAGE_SIZE = 5;

const STATUS: Record<IntegrationStatusId, { label: string; tone: string; dot: string }> = {
  PENDING: { label: "Waiting for the client", tone: "text-[var(--warning-500)]", dot: "bg-[var(--warning-500)]" },
  CONNECTED: { label: "Connected", tone: "text-[var(--success-500)]", dot: "bg-[var(--success-500)]" },
  NEEDS_RECONNECT: { label: "Needs reconnecting", tone: "text-[var(--danger-500)]", dot: "bg-[var(--danger-500)]" },
  DISCONNECTED: { label: "Disconnected", tone: "text-[var(--text-4)]", dot: "bg-[var(--text-4)]" },
};

/** What a run did, in a few words. */
export function runSummary(s: Partial<IntegrationSyncStats> | null | undefined): string {
  const parts = [s?.created && `${s.created} new`, s?.matched && `${s.matched} matched`, s?.updated && `${s.updated} updated`, s?.releases && `${s.releases} ${s.releases === 1 ? "release" : "releases"}`, s?.comments && `${s.comments} ${s.comments === 1 ? "comment" : "comments"}`, s?.sent && `${s.sent} sent back`, s?.refused && `${s.refused} not taken`, s?.toReview && `${s.toReview} to review`].filter(Boolean);
  return parts.join(" · ");
}

export function connectionName(c: Pick<IntegrationConnectionDTO, "scopeName">): string {
  return c.scopeName ?? "New connection";
}

function syncLine(c: IntegrationConnectionDTO): string {
  const reads = isCollector(c.provider);
  const push = isPush(c.provider);
  if (push && !c.lastSyncedAt) return c.status === "CONNECTED" ? "Nothing sent yet" : "Never used";
  if (c.syncing) return reads ? "Reading now…" : "Syncing now…";
  if (!c.lastSyncedAt) return c.status === "CONNECTED" && !c.lastSyncError && !reads ? "First sync starting" : reads ? "Not read yet" : "Not synced yet";
  // Not "to review": that was true when it ran, and the Review button has the count now.
  return [`${reads ? "Read" : push ? "Last sent" : "Synced"} ${formatRelative(c.lastSyncedAt)}`, runSummary({ ...c.lastSyncStats, toReview: 0 }), c.lastSyncStats?.partial && "more to come"].filter(Boolean).join(" · ");
}

function ConnectionRow({ slug, c, onRelink, relinking, onReview, onStatuses, onColumns, onPeople }: { slug: string; c: IntegrationConnectionDTO; onRelink: () => void; relinking: boolean; onReview: () => void; onStatuses: () => void; onColumns: () => void; onPeople: () => void }) {
  const sync = useSyncIntegration(slug);
  const disconnect = useDisconnectIntegration(slug);
  const remove = useRemoveIntegration(slug);
  const sending = useIntegrationSending(slug);
  const { success, error } = useToast();
  const st = STATUS[c.status];
  const name = connectionName(c);
  const live = c.status === "CONNECTED";
  const reads = isCollector(c.provider);
  const push = isPush(c.provider);
  // Nothing to switch off: it never went live, or already is, or it's a one-off read.
  const removable = c.status === "DISCONNECTED" || reads || (c.status === "PENDING" && !c.scopeKey);
  const tool = providerInfo(c.provider).label;
  const unsure = c.statuses?.filter((s) => s.unsure).length ?? 0;
  const note = c.lastSyncError ?? c.lastSyncStats?.notes?.[0] ?? null;
  const failed = (what: string) => (e: unknown) => error(what, e instanceof Error ? e.message : undefined);

  return (
    <li className="grid gap-3 px-4 py-3.5 @2xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] @2xl:items-center" data-integration-row>
      <div className="flex min-w-0 items-start gap-3">
        <ProviderMark provider={c.provider} />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium text-[var(--text-1)]" title={name}>
            {name}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-4)]">
            <span className={cn("inline-flex items-center gap-1.5 uppercase tracking-[0.08em]", st.tone)} style={MONO}>
              <span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} aria-hidden />
              {st.label}
            </span>
            {c.siteUrl ? (
              <a href={c.siteUrl} target="_blank" rel="noreferrer" className="truncate hover:underline">
                {c.siteName ?? "Open"}
              </a>
            ) : c.siteName ? (
              <span className="truncate">{c.siteName}</span>
            ) : null}
            {c.connectedByName ? <span>by {c.connectedByName}</span> : null}
          </p>
        </div>
      </div>
      <div className="min-w-0 text-[12px] text-[var(--text-3)]">
        <p>{syncLine(c)}</p>
        {c.stuckCount ? (
          <div className="mb-1" data-integration-stuck>
            <p className="text-[var(--warning-500)]">
              {c.stuckCount} {c.stuckCount === 1 ? "card has a change" : "cards have changes"} {tool} wouldn&apos;t take
            </p>
            <ul className="mt-0.5 space-y-0.5 text-[11px]">
              {c.stuck.map((s) => (
                <li key={s.taskId} className="truncate" title={s.reasons.join("\n")}>
                  <Link href={`/app/portal/${slug}/tasks?task=${s.taskId}`} className="hover:underline">
                    {[s.key, s.title].filter(Boolean).join(" ")}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {c.linkedCount ? (
          <p className="text-[var(--text-4)]">
            {c.linkedCount} {c.linkedCount === 1 ? "card" : "cards"} linked{c.instant ? ` · ${tool} tells us as things change` : ""}
          </p>
        ) : null}
        {live && (c.statuses || c.ownColumns || c.ownPeople) ? (
          <p className={cn("flex flex-wrap gap-x-3", unsure > 0 && "text-[var(--warning-500)]")}>
            {unsure ? `${unsure} ${unsure === 1 ? "status wasn't" : "statuses weren't"} recognised, so ${unsure === 1 ? "it's" : "they're"} in To do. ` : null}
            {c.statuses ? (
              <button type="button" onClick={onStatuses} className="app-button app-button-hyperlink" data-integration-statuses>
                {unsure ? "Say where they go" : "Where statuses go"}
              </button>
            ) : null}
            {c.ownColumns ? (
              <button type="button" onClick={onColumns} className="app-button app-button-hyperlink" data-integration-columns>
                Match columns
              </button>
            ) : null}
            {c.ownPeople ? (
              <button type="button" onClick={onPeople} className="app-button app-button-hyperlink" data-integration-people>
                Match people
              </button>
            ) : null}
          </p>
        ) : null}
        {note ? (
          <p className={cn("mt-1 line-clamp-3 [overflow-wrap:anywhere]", c.lastSyncError ? "text-[var(--danger-500)]" : "text-[var(--text-4)]")} title={note}>
            {note}
          </p>
        ) : null}
        {live && c.sendChanges !== null ? (
          <div className="mt-1.5 flex items-start gap-2">
            <Switch
              checked={c.sendChanges}
              disabled={sending.isPending}
              label={`Send changes to ${tool}`}
              onChange={(sendChanges) => {
                if (sendChanges && !window.confirm(`Send changes to ${tool}? From now on, editing a linked card's title, description, status, priority, due date, release or who's on it here also changes it in the client's ${tool}. What already differs is left alone.`)) return;
                sending.mutate({ id: c.id, sendChanges }, { onError: failed("Couldn't change that") });
              }}
            />
            <span>Send changes to {tool}</span>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 @2xl:justify-end">
        {c.reviewCount ? (
          <Button type="button" variant="primary" size="xs" onClick={onReview}>
            Review {c.reviewCount}
          </Button>
        ) : null}
        {live && !push ? (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            loading={sync.isPending}
            disabled={c.syncing}
            leadingIcon={<ArrowPathIcon className="h-3.5 w-3.5" />}
            onClick={() => sync.mutate(c.id, { onSuccess: (r) => success(reads ? "Read" : "Synced", runSummary(r.stats) || "Nothing new"), onError: failed(reads ? "Couldn't read it" : "Couldn't sync") })}
          >
            {reads ? "Read again" : "Sync now"}
          </Button>
        ) : null}
        {usesConnectLink(c.provider) || push ? (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            loading={relinking}
            onClick={() => {
              if (push && live && !window.confirm(`Make a new address for ${name}? The one in use now stops working straight away.`)) return;
              onRelink();
            }}
          >
            {push ? "New address" : live ? "Reconnect" : "New link"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="tertiary"
          size="xs"
          loading={disconnect.isPending || remove.isPending}
          onClick={() => {
            if (removable) {
              if (!window.confirm(`Remove ${name}? Cards already on the board stay, but they won't be linked any more.`)) return;
              remove.mutate(c.id, { onError: failed("Couldn't remove it") });
            } else {
              if (!window.confirm(`Disconnect ${name}? ${push ? "Its address stops working" : "Syncing stops and its key is deleted"}. Cards already on the board stay, and connecting it again carries on from here.`)) return;
              disconnect.mutate(c.id, { onError: failed("Couldn't disconnect") });
            }
          }}
        >
          {removable ? "Remove" : "Disconnect"}
        </Button>
      </div>
    </li>
  );
}

export function ClientIntegrationsCard({ number, slug }: { number: string; slug: string }) {
  const q = useClientIntegrations(slug);
  const relink = useAddIntegration(slug);
  const collect = useSyncIntegration(slug);
  const { success, error } = useToast();
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<{ provider: IntegrationProviderId; url: string } | null>(null);
  const [reviewing, setReviewing] = useState<{ id: string; name: string } | null>(null);
  const [placing, setPlacing] = useState<IntegrationConnectionDTO | null>(null);
  const [matching, setMatching] = useState<IntegrationConnectionDTO | null>(null);
  const [pairing, setPairing] = useState<IntegrationConnectionDTO | null>(null);
  const [page, setPage] = useState(0);
  const connections = q.data?.connections ?? [];
  const current = Math.min(page, Math.max(0, Math.ceil(connections.length / INTEGRATIONS_PAGE_SIZE) - 1));

  function newLink(c: IntegrationConnectionDTO) {
    if (c.provider === "AI") return;
    relink.mutate(
      { provider: c.provider, connectionId: c.id },
      {
        onSuccess: (r) => r.connectUrl && setLink({ provider: c.provider, url: r.connectUrl }),
        onError: (e) => error("Couldn't make a link", e instanceof Error ? e.message : undefined),
      },
    );
  }

  const readAgain = (id: string) => collect.mutate(id, { onError: (e) => error("Couldn't sync", e instanceof Error ? e.message : undefined) });

  function runCollector(id: string) {
    success("Reading", "This can take a minute. What it finds waits here for you to check.");
    collect.mutate(id, {
      onSuccess: (r) => success("Finished reading", runSummary(r.stats) || "It didn't find any work in there"),
      onError: (e) => error("Couldn't read it", e instanceof Error ? e.message : undefined),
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
        {q.data ? (
          <Button type="button" variant="secondary" size="xs" leadingIcon={<PlusIcon className="h-3.5 w-3.5" />} onClick={() => setAdding(true)}>
            Add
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
        <div className="max-h-[420px] min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" data-pair-body>
          {connections.length ? (
            <>
              <ul className="divide-y divide-[var(--border-1)]">
                {connections.slice(current * INTEGRATIONS_PAGE_SIZE, (current + 1) * INTEGRATIONS_PAGE_SIZE).map((c) => (
                  <ConnectionRow
                    key={c.id}
                    slug={slug}
                    c={c}
                    onRelink={() => newLink(c)}
                    relinking={relink.isPending && relink.variables?.provider !== "AI" && relink.variables?.connectionId === c.id}
                    onReview={() => setReviewing({ id: c.id, name: connectionName(c) })}
                    onStatuses={() => setPlacing(c)}
                    onColumns={() => setMatching(c)}
                    onPeople={() => setPairing(c)}
                  />
                ))}
              </ul>
              {connections.length > INTEGRATIONS_PAGE_SIZE ? (
                <div className="border-t border-[var(--border-1)] px-4 py-1.5">
                  <Pager page={current} pageSize={INTEGRATIONS_PAGE_SIZE} total={connections.length} onPage={setPage} label="Integration pages" />
                </div>
              ) : null}
            </>
          ) : (
            <p className="px-4 py-5 text-sm text-[var(--text-3)]">Connect the client&apos;s own tools and their work appears on this board, matched to what&apos;s already here and kept up to date.</p>
          )}
        </div>
      )}

      {/* Pinned to the foot, like the Projects footnote beside it, so the two cards end level. */}
      {q.data ? (
        <p className="mt-auto border-t border-[var(--border-1)] px-4 py-2.5 text-[11px] text-[var(--text-4)]">
          Changes made here are usually sent within a minute. Most tools are checked every 5 minutes, or tell us straight away. When both sides change the same thing, the client&apos;s tool wins.
        </p>
      ) : null}

      {adding && q.data ? <AddIntegrationDialog slug={slug} providers={q.data.providers} onClose={() => setAdding(false)} onCollector={runCollector} /> : null}
      {link ? <AddIntegrationDialog slug={slug} providers={[]} relink={link} onClose={() => setLink(null)} onCollector={runCollector} /> : null}
      {placing?.statuses ? (
        <IntegrationStatusesDialog
          slug={slug}
          id={placing.id}
          tool={isPush(placing.provider) ? connectionName(placing) : providerInfo(placing.provider).label}
          arrives={isPush(placing.provider)}
          places={placing.statuses}
          onClose={() => setPlacing(null)}
          onSaved={() => {
            if (!isPush(placing.provider)) readAgain(placing.id);
          }}
        />
      ) : null}
      {matching ? <IntegrationColumnsDialog slug={slug} id={matching.id} tool={providerInfo(matching.provider).label} sends={matching.sendChanges === true} onClose={() => setMatching(null)} onSaved={() => readAgain(matching.id)} /> : null}
      {pairing ? <IntegrationPeopleDialog slug={slug} id={pairing.id} tool={providerInfo(pairing.provider).label} sends={pairing.sendChanges === true} onClose={() => setPairing(null)} onSaved={() => readAgain(pairing.id)} /> : null}
      {reviewing ? <IntegrationReviewsDialog slug={slug} connectionId={reviewing.id} name={reviewing.name} onClose={() => setReviewing(null)} /> : null}
    </section>
  );
}
