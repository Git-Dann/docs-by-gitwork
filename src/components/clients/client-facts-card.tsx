"use client";

/**
 * The Portal client page's Facts and decisions card (§374): the client's fact sheet and decisions
 * log, pulled from its meetings and request threads by the client-facts cron. Newest first, one
 * line each, with its kind, its source (a meeting opens on this page) and the day it was said.
 * Lines a later one replaced fold away under "Earlier"; a line marked wrong goes under "Marked
 * wrong", from where it can be put back. Internal only: the API refuses guests, and nothing here
 * reaches the client's wiki. Five lines a page, so the card's height stays bounded.
 */

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUturnLeftIcon, ChatBubbleLeftRightIcon, ChevronDownIcon, InboxArrowDownIcon, NoSymbolIcon } from "@heroicons/react/24/outline";
import { apiFetch } from "@/lib/api";
import { cn, formatDate } from "@/lib/format";
import { FACT_KIND_LABEL, factSourceHref, splitFacts, type ClientFactView, type ClientFactsResponse } from "@/lib/client-facts";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { Pager } from "@/components/ui/pager";
import { useToast } from "@/components/ui/toast";

const MONO = { fontFamily: "var(--font-mono)" } as const;
const PAGE_SIZE = 5;

const factsKey = (slug: string) => ["client-facts", slug] as const;

function useClientFacts(slug: string) {
  return useQuery({
    queryKey: factsKey(slug),
    queryFn: () => apiFetch<ClientFactsResponse>(`/api/clients/${encodeURIComponent(slug)}/facts`),
    staleTime: 60_000,
  });
}

function useSetFactHidden(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      apiFetch<{ fact: ClientFactView }>(`/api/clients/${encodeURIComponent(slug)}/facts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, hidden }),
      }),
    onSuccess: ({ fact }) => {
      qc.setQueryData<ClientFactsResponse>(factsKey(slug), (old) =>
        old ? { ...old, facts: old.facts.map((f) => (f.id === fact.id ? fact : f)) } : old,
      );
    },
  });
}

/** Decision in blue, fact in neutral: DESIGN.md's badge recipe. */
function KindBadge({ kind }: { kind: ClientFactView["kind"] }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-[4px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        kind === "decision" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-slate-300 bg-slate-100 text-slate-600",
      )}
    >
      {FACT_KIND_LABEL[kind]}
    </span>
  );
}

function SourceLink({ slug, fact }: { slug: string; fact: ClientFactView }) {
  const Icon = fact.sourceType === "request" ? InboxArrowDownIcon : ChatBubbleLeftRightIcon;
  return (
    <Link
      href={factSourceHref(slug, fact.sourceType, fact.sourceId)}
      scroll={false}
      className="inline-flex min-w-0 items-center gap-1 text-[var(--brand-700)] hover:underline"
      title={fact.sourceType === "request" ? `Request: ${fact.sourceTitle} (opens the wiki's Requests)` : `Meeting: ${fact.sourceTitle}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">{fact.sourceTitle}</span>
    </Link>
  );
}

function FactRow({
  slug,
  fact,
  canHide,
  busy,
  muted,
  onToggle,
}: {
  slug: string;
  fact: ClientFactView;
  canHide: boolean;
  busy: boolean;
  muted?: boolean;
  onToggle: () => void;
}) {
  const hidden = Boolean(fact.hiddenAt);
  return (
    <li className="flex items-start gap-3 px-4 py-2.5" data-fact-row>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-2">
          <KindBadge kind={fact.kind} />
          <p className={cn("min-w-0 text-[14px] leading-5", muted ? "text-[var(--text-3)]" : "text-[var(--text-1)]")}>{fact.text}</p>
        </div>
        <p className="mt-1 flex min-w-0 items-center gap-x-2 text-[11px] text-[var(--text-4)]">
          <SourceLink slug={slug} fact={fact} />
          <span className="shrink-0" aria-hidden>
            ·
          </span>
          <span className="widget-timestamp shrink-0 whitespace-nowrap" style={MONO}>
            {formatDate(fact.sourceDate)}
          </span>
        </p>
      </div>
      {canHide ? (
        <button
          type="button"
          onClick={onToggle}
          disabled={busy}
          className="app-button app-button-secondary app-button-xs shrink-0"
          title={hidden ? "Put this line back" : "Mark this line as wrong: it's hidden here and from Dispatch"}
        >
          {hidden ? <ArrowUturnLeftIcon className="h-3.5 w-3.5" /> : <NoSymbolIcon className="h-3.5 w-3.5" />}
          {hidden ? "Put back" : "Wrong"}
        </button>
      ) : null}
    </li>
  );
}

function Fold({ label, count, open, onToggle }: { label: string; count: number; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex w-full items-center justify-between gap-3 border-t border-[var(--border-1)] px-4 py-2 text-left transition-colors hover:bg-[var(--surface-1)]"
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]" style={MONO}>
        {label} ({count})
      </span>
      <ChevronDownIcon className={cn("h-3.5 w-3.5 text-[var(--text-4)] transition-transform", open && "rotate-180")} aria-hidden />
    </button>
  );
}

export function ClientFactsCard({ number, slug }: { number: string; slug: string }) {
  const q = useClientFacts(slug);
  const setHidden = useSetFactHidden(slug);
  const { undo, error } = useToast();
  const [page, setPage] = useState(0);
  const [showEarlier, setShowEarlier] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const data = q.data;
  const { live, earlier, hidden } = splitFacts(data?.facts ?? []);
  const decisions = live.filter((f) => f.kind === "decision").length;
  // A list that shrank (a line marked wrong) never leaves us on a page past its end.
  const current = Math.min(page, Math.max(0, Math.ceil(live.length / PAGE_SIZE) - 1));

  async function toggle(fact: ClientFactView) {
    const hide = !fact.hiddenAt;
    setBusyId(fact.id);
    try {
      await setHidden.mutateAsync({ id: fact.id, hidden: hide });
      if (hide) undo("Line marked as wrong", () => setHidden.mutateAsync({ id: fact.id, hidden: false }), { variant: "success" });
    } catch (err) {
      error("Couldn't change that line", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  }

  const row = (fact: ClientFactView, muted?: boolean) => (
    <FactRow
      key={fact.id}
      slug={slug}
      fact={fact}
      canHide={Boolean(data?.canHide)}
      busy={busyId === fact.id}
      muted={muted}
      onToggle={() => void toggle(fact)}
    />
  );

  return (
    <section className="widget-card flex h-full flex-col" data-client-facts aria-label="Facts and decisions">
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{number}</span>
          {" // FACTS AND DECISIONS"}
        </span>
        {live.length ? (
          <span className="widget-header__status">
            {decisions} DECISION{decisions === 1 ? "" : "S"} · {live.length - decisions} FACT{live.length - decisions === 1 ? "" : "S"}
          </span>
        ) : null}
      </div>

      {q.isPending ? (
        <div className="space-y-2 p-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : q.isError || !data ? (
        <p className="px-4 py-5 text-sm text-[var(--text-3)]">
          Couldn&apos;t load the facts just now.{" "}
          <button type="button" onClick={() => void q.refetch()} className="app-button app-button-hyperlink">
            Try again
          </button>
        </p>
      ) : (
        <>
          {live.length === 0 ? (
            <p className="px-4 py-5 text-sm text-[var(--text-3)]">
              Nothing yet. Facts and decisions are pulled from this client&apos;s meeting notes and request threads every half hour, each with
              where it came from.
            </p>
          ) : (
            <ul className="flex-1 divide-y divide-[var(--border-1)]">{live.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((f) => row(f))}</ul>
          )}
          {live.length > PAGE_SIZE ? (
            <div className="border-t border-[var(--border-1)] px-4 py-1.5">
              <Pager page={current} pageSize={PAGE_SIZE} total={live.length} onPage={setPage} label="Fact pages" />
            </div>
          ) : null}

          {earlier.length ? (
            <>
              <Fold label="Earlier" count={earlier.length} open={showEarlier} onToggle={() => setShowEarlier((v) => !v)} />
              {showEarlier ? <ul className="divide-y divide-[var(--border-1)] bg-[var(--surface-1)]">{earlier.map((f) => row(f, true))}</ul> : null}
            </>
          ) : null}
          {hidden.length ? (
            <>
              <Fold label="Marked wrong" count={hidden.length} open={showHidden} onToggle={() => setShowHidden((v) => !v)} />
              {showHidden ? <ul className="divide-y divide-[var(--border-1)] bg-[var(--surface-1)]">{hidden.map((f) => row(f, true))}</ul> : null}
            </>
          ) : null}

          <p className="mt-auto border-t border-[var(--border-1)] px-4 py-2.5 text-[11px] text-[var(--text-4)]">
            Read by AI from meetings and requests, for the team only. Check the source before relying on a line.
            {data.pricedHidden ? ` ${data.pricedHidden} line${data.pricedHidden === 1 ? " carries" : "s carry"} prices you can't see.` : ""}
          </p>
        </>
      )}
    </section>
  );
}
