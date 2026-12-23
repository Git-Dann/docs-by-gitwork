"use client";

/**
 * Dispatch → Tuning (§304; on Dispatch's own page since §371): the Answer audit, from Afterdesk's "Depot · Tuning" design
 * (Review → Fix the cause). People rate Dispatch's answers; a thumbs down lands here with the
 * question, the answer, what Dispatch looked at and the library sources it read. A Super Admin
 * picks why it went wrong, fixes it at the source (a source's weight, right here) and resolves it.
 *
 * Reads ratings only. Chats stay private: a rating is a copy its rater chose to share.
 *
 * The second slice (§305) adds tabs beside the audit: Vocabulary, Answer rules, Approved answers
 * and Test questions (tuning-editors.tsx), all edited as a draft under one Publish bar. The audit
 * gains two queues, "No answer" and "Low confidence": thumbs-down ratings whose answer Dispatch
 * itself flagged, sent in by the person from under that answer. A rated answer can go straight
 * into Approved answers or Test questions.
 */

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowTopRightOnSquareIcon, CheckCircleIcon, HandThumbDownIcon, HandThumbUpIcon, WrenchScrewdriverIcon } from "@heroicons/react/24/outline";
import { SettingsCard } from "@/components/settings/settings-card";
import { WeightControl } from "@/components/settings/knowledge-library";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { cn, formatRelative } from "@/lib/format";
import { Markdown } from "@/lib/markdown";
import { Segmented } from "@/components/ui/segmented";
import { useClientList } from "@/hooks/use-proposals";
import { ApprovedDialog, ApprovedEditor, PublishBar, RulesEditor, TestDialog, TestsEditor, VocabularyEditor, useSaveDraft, useTuningState } from "@/components/settings/tuning-editors";
import { PRIORITY_LABEL, PRIORITY_MEANS, type LibraryPriority } from "@/lib/dispatch/library";
import type { TuningView } from "@/lib/dispatch/page";
import { CAUSE_FIX, CAUSE_LABEL, ROOT_CAUSES, SIGNAL_LABEL, type AnswerSignal, type RootCause, type TuningSummary } from "@/lib/dispatch/tuning";

type Filter = "review" | "no_answer" | "low_confidence" | "down" | "up" | "resolved";
type Tab = TuningView;

interface Row {
  id: string;
  rating: "up" | "down";
  status: "open" | "resolved";
  question: string;
  comment: string | null;
  cause: RootCause | null;
  signal: AnswerSignal | null;
  by: string | null;
  client: { id: string; name: string } | null;
  createdAt: string;
}

interface Detail extends Row {
  answer: string;
  steps: string[];
  sources: { id: string; title: string; sourceUrl: string | null; priority: LibraryPriority; client: { id: string; name: string } | null }[];
  note: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

interface ListReply {
  summary: TuningSummary;
  ratings: Row[];
  windowDays: number;
  signals: Record<AnswerSignal, number>;
}

const KEY = ["dispatch-tuning"] as const;
const JSON_HEADERS = { "Content-Type": "application/json" };
const MONO = { fontFamily: "var(--font-mono)" } as const;

const FILTERS: { id: Filter; label: string }[] = [
  { id: "review", label: "Needs review" },
  { id: "no_answer", label: "No answer" },
  { id: "low_confidence", label: "Low confidence" },
  { id: "down", label: "Thumbs down" },
  { id: "up", label: "Thumbs up" },
  { id: "resolved", label: "Resolved" },
];

const EMPTY_FOR: Record<Filter, string> = {
  review: "Nothing waiting. Every thumbs down has been looked at.",
  no_answer: "No unanswered questions sent in.",
  low_confidence: "No unsure answers sent in.",
  down: "No thumbs down yet.",
  up: "No thumbs up yet.",
  resolved: "Nothing resolved yet.",
};

const TABS: { value: Tab; label: string }[] = [
  { value: "audit", label: "Answer audit" },
  { value: "vocabulary", label: "Vocabulary" },
  { value: "rules", label: "Answer rules" },
  { value: "approved", label: "Approved answers" },
  { value: "tests", label: "Test questions" },
];

/** `initialView` opens on one tab, from the page's `?view=` (Needs you's failing tests open on Test questions). */
export function TuningPanel({ initialView }: { initialView?: TuningView } = {}) {
  const [tab, setTab] = useState<Tab>(initialView ?? "audit");
  const state = useTuningState();
  const clientsQ = useClientList();
  const clientName = useMemo(() => {
    const m = new Map((clientsQ.data?.clients ?? []).map((c) => [c.id, c.name]));
    return (id: string) => m.get(id) ?? null;
  }, [clientsQ.data]);

  return (
    <div className="space-y-5">
      <div className="-mx-1 overflow-x-auto px-1">
        <Segmented label="Tuning" options={TABS} value={tab} onChange={setTab} className="[&_button]:whitespace-nowrap" />
      </div>
      {tab !== "audit" ? (
        state.isLoading ? (
          <LoadingState label="Opening the draft…" variant="block" />
        ) : !state.data ? (
          <p className="text-sm text-[var(--text-3)]">{state.error instanceof Error ? state.error.message : "The draft didn't load."}</p>
        ) : (
          <>
            <PublishBar state={state.data} clientName={clientName} />
            {tab === "vocabulary" ? <VocabularyEditor config={state.data.draft} /> : null}
            {tab === "rules" ? <RulesEditor config={state.data.draft} /> : null}
            {tab === "approved" ? <ApprovedEditor config={state.data.draft} clientName={clientName} use={state.data.approvedUse} liveIds={state.data.live ? new Set(state.data.liveApprovedIds ?? []) : null} /> : null}
            {tab === "tests" ? <TestsEditor /> : null}
          </>
        )
      ) : (
        <>
          {state.data && state.data.changes.total > 0 ? <PublishBar state={state.data} clientName={clientName} /> : null}
          <AnswerAudit />
        </>
      )}
    </div>
  );
}

function AnswerAudit() {
  const [filter, setFilter] = useState<Filter>("review");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ kind: "approved" | "test"; r: Detail } | null>(null);
  const tuning = useTuningState();
  const saveDraft = useSaveDraft();
  const q = useQuery({ queryKey: [...KEY, filter], queryFn: () => apiFetch<ListReply>(`/api/dispatch/tuning?filter=${filter}`), staleTime: 15_000 });

  if (q.isLoading) return <LoadingState label="Opening the answer audit…" variant="block" />;
  if (q.error || !q.data) {
    return (
      <SettingsCard title="Answer audit">
        <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "The answer audit didn't load."}</p>
      </SettingsCard>
    );
  }
  const { summary, ratings, windowDays } = q.data;

  return (
    <div className="space-y-6">
      <SettingsCard
        title="Answer audit"
        description={`Answers people rated in Dispatch over the last ${windowDays} days. Each thumbs down carries the question, the answer and the sources Dispatch read, and nothing else from the chat.`}
      >
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--border-2)] sm:grid-cols-4">
          <Figure label="Answers rated" value={summary.rated.toLocaleString("en-GB")} />
          <Figure label="Helpful" value={summary.helpfulPct === null ? "–" : `${summary.helpfulPct}%`} tone={summary.helpfulPct !== null && summary.helpfulPct >= 80 ? "success" : undefined} />
          <Figure
            label="Needs review"
            value={summary.needsReview.toLocaleString("en-GB")}
            tone={summary.needsReview ? "warning" : undefined}
            pressed={filter === "review"}
            onClick={() => setFilter("review")}
          />
          <Figure label="Resolved" value={summary.resolved.toLocaleString("en-GB")} pressed={filter === "resolved"} onClick={() => setFilter("resolved")} />
        </div>

        <div role="tablist" aria-label="Show" className="mt-4 flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                filter === f.id
                  ? "border-[var(--brand-300)] bg-[var(--surface-brand-soft)] text-[var(--brand-700)]"
                  : "border-[var(--border-2)] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
              )}
            >
              {f.label}
              {f.id === "no_answer" || f.id === "low_confidence" ? (q.data.signals[f.id] ? <span className="ml-1.5 tabular-nums">{q.data.signals[f.id]}</span> : null) : null}
            </button>
          ))}
        </div>

        {ratings.length === 0 ? (
          <p className="mt-4 rounded-[10px] border border-dashed border-[var(--border-2)] px-4 py-6 text-center text-sm text-[var(--text-3)]">
            {summary.rated === 0 ? "No answers rated yet. A thumbs up or down appears under each answer in Dispatch." : EMPTY_FOR[filter]}
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border-2)] overflow-hidden rounded-[10px] border border-[var(--border-2)]">
            {ratings.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpenId(r.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-1)]">
                  <RatingMark rating={r.rating} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block text-sm font-medium text-[var(--text-1)]">{r.question}</span>
                    {r.comment ? <span className="mt-0.5 line-clamp-1 block text-xs text-[var(--text-2)]">&ldquo;{r.comment}&rdquo;</span> : null}
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-4)]">
                      {r.by ? <span>{r.by}</span> : null}
                      {r.client ? <span>· {r.client.name}</span> : null}
                      <span>· {formatRelative(r.createdAt)}</span>
                      {r.signal ? <span className="text-[var(--warning-text)]">· {SIGNAL_LABEL[r.signal]}</span> : null}
                    </span>
                  </span>
                  <span className="shrink-0">
                    {r.rating === "down" ? (
                      r.status === "resolved" ? (
                        <span className="inline-flex items-center gap-1 text-xs text-[var(--success-text)]">
                          <CheckCircleIcon aria-hidden className="h-3.5 w-3.5" />
                          {r.cause ? CAUSE_LABEL[r.cause] : "Resolved"}
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--warning-text)]">{r.cause ? CAUSE_LABEL[r.cause] : "To review"}</span>
                      )
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>

      <SettingsCard title="How tuning works">
        <ol className="grid gap-3 sm:grid-cols-3">
          <HowStep n={1} title="Review">
            A thumbs down lands here with the question, the answer and what Dispatch read.
          </HowStep>
          <HowStep n={2} title="Find the cause">
            An old source, the wrong one, something missing, or the question misread.
          </HowStep>
          <HowStep n={3} title="Fix it at the source">
            Pin, lower or exclude a source, or add what was missing to the Library. Then resolve.
          </HowStep>
        </ol>
      </SettingsCard>

      {openId ? (
        <RatingDialog
          id={openId}
          onClose={() => setOpenId(null)}
          onAdd={(kind, r) => {
            setOpenId(null);
            setAdding({ kind, r });
          }}
        />
      ) : null}
      {adding?.kind === "approved" && tuning.data ? (
        <ApprovedDialog
          title="Add to approved answers"
          entry={{ question: adding.r.question.slice(0, 300), answer: adding.r.rating === "up" ? adding.r.answer.slice(0, 4000) : "", clientId: adding.r.client?.id ?? null }}
          onClose={() => setAdding(null)}
          onSave={async (a) => {
            if (await saveDraft((c) => ({ ...c, approved: [...c.approved, a] }), "Added to the draft. Publish it to make it live.")) setAdding(null);
          }}
        />
      ) : null}
      {adding?.kind === "test" ? <TestDialog test={null} initial={{ question: adding.r.question.slice(0, 500), clientId: adding.r.client?.id ?? null }} onClose={() => setAdding(null)} /> : null}
    </div>
  );
}

function RatingMark({ rating }: { rating: "up" | "down" }) {
  const Icon = rating === "up" ? HandThumbUpIcon : HandThumbDownIcon;
  return (
    <span
      aria-label={rating === "up" ? "Thumbs up" : "Thumbs down"}
      className={cn(
        "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px]",
        rating === "up" ? "bg-[var(--success-50)] text-[var(--success-text)]" : "bg-[var(--warning-50)] text-[var(--warning-text)]",
      )}
    >
      <Icon aria-hidden className="h-4 w-4" />
    </span>
  );
}

function Figure({ label, value, tone, pressed, onClick }: { label: string; value: string; tone?: "success" | "warning"; pressed?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className={cn("block text-[22px] font-medium leading-none tabular-nums", tone === "warning" ? "text-[var(--warning-text)]" : tone === "success" ? "text-[var(--success-text)]" : "text-[var(--text-1)]")} style={MONO}>
        {value}
      </span>
      <span className="mt-1.5 block text-xs text-[var(--text-3)]">{label}</span>
    </>
  );
  const cls = "block px-4 py-3 text-left";
  if (!onClick) return <div className={cn(cls, "bg-[var(--surface-0)]")}>{body}</div>;
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} className={cn(cls, "transition-colors", pressed ? "bg-[var(--surface-brand-soft)]" : "bg-[var(--surface-0)] hover:bg-[var(--surface-1)]")}>
      {body}
    </button>
  );
}

function HowStep({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4">
      <span className="text-[10px] tracking-[0.12em] text-[var(--text-4)]" style={MONO}>
        {String(n).padStart(2, "0")}
      </span>
      <p className="mt-2 text-sm font-semibold text-[var(--text-1)]">{title}</p>
      <p className="mt-1 text-xs leading-[1.5] text-[var(--text-3)]">{children}</p>
    </li>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.8px] text-[var(--text-4)]" style={MONO}>
        {label}
      </h3>
      {children}
    </section>
  );
}

function RatingDialog({ id, onClose, onAdd }: { id: string; onClose: () => void; onAdd: (kind: "approved" | "test", r: Detail) => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [...KEY, "one", id], queryFn: () => apiFetch<{ rating: Detail }>(`/api/dispatch/tuning/${id}`) });
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const tuning = useTuningState();
  const r = q.data?.rating;
  const note = noteDraft ?? r?.note ?? "";

  async function save(body: { cause?: RootCause | null; note?: string | null; status?: "open" | "resolved" }, done?: string) {
    setBusy(Object.keys(body).join());
    try {
      const out = await apiFetch<{ rating: Detail }>(`/api/dispatch/tuning/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
      queryClient.setQueryData([...KEY, "one", id], out);
      await queryClient.invalidateQueries({ queryKey: KEY, exact: false });
      if (done) toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't save.");
    } finally {
      setBusy(null);
    }
  }

  async function weigh(fileId: string, priority: LibraryPriority) {
    setBusy(`weight:${fileId}`);
    try {
      await apiFetch(`/api/dispatch/library/${fileId}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ priority }) });
      await Promise.all([queryClient.invalidateQueries({ queryKey: [...KEY, "one", id] }), queryClient.invalidateQueries({ queryKey: ["dispatch-library"] })]);
      toast.success(`${PRIORITY_LABEL[priority]}: ${PRIORITY_MEANS[priority]}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't save.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={onClose} title={r?.rating === "up" ? "Rated helpful" : "Rated not helpful"} panelClassName="w-full max-w-[680px]">
      <div className="max-h-[calc(100dvh-140px)] space-y-5 overflow-y-auto p-5">
        {q.isLoading ? <LoadingState label="Opening it…" variant="block" /> : null}
        {q.error ? <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "It didn't load."}</p> : null}
        {r ? (
          <>
            <p className="text-xs text-[var(--text-4)]">
              {r.by ?? "Someone"}
              {r.client ? ` · ${r.client.name}` : ""} · {formatRelative(r.createdAt)}
            </p>

            <Section label="They asked">
              <p className="text-sm whitespace-pre-wrap text-[var(--text-1)]">{r.question}</p>
            </Section>

            <Section label="Dispatch answered">
              <div className="max-h-[260px] overflow-y-auto rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3.5 py-2.5 text-sm leading-6 text-[var(--text-1)]">
                <Markdown compact className="space-y-2">
                  {r.answer}
                </Markdown>
              </div>
            </Section>

            {r.comment ? (
              <Section label="What they said was wrong">
                <p className="rounded-[10px] bg-[var(--warning-50)] px-3.5 py-2.5 text-sm text-[var(--text-1)]">{r.comment}</p>
              </Section>
            ) : null}

            <Section label="What Dispatch did">
              {r.steps.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {r.steps.map((s) => (
                    <li key={s} className="rounded-full border border-[var(--border-2)] px-2.5 py-0.5 text-xs text-[var(--text-2)]">
                      {s}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--text-3)]">Answered without looking anything up.</p>
              )}
            </Section>

            <Section label="Library sources it read">
              {r.sources.length ? (
                <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
                  {r.sources.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-[var(--text-1)]">{s.title}</span>
                        <span className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-4)]">
                          {s.client ? <span>{s.client.name}</span> : <span>Every client</span>}
                          {s.sourceUrl ? (
                            <a href={s.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:text-[var(--text-2)]">
                              Open page
                              <ArrowTopRightOnSquareIcon aria-hidden className="h-3 w-3" />
                            </a>
                          ) : null}
                        </span>
                      </span>
                      <WeightControl label={`Weight for ${s.title}`} value={s.priority} disabled={!!busy} onChange={(p) => void weigh(s.id, p)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--text-3)]">None. If it should have used one, add it to the Library.</p>
              )}
            </Section>

            <Section label="Keep it right next time">
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" size="sm" disabled={!tuning.data} onClick={() => onAdd("approved", r)}>
                  Add to approved answers
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => onAdd("test", r)}>
                  Add to test questions
                </Button>
              </div>
            </Section>

            {r.rating === "down" ? (
              <>
                <Section label="Why it went wrong">
                  <div role="radiogroup" aria-label="Why it went wrong" className="flex flex-wrap gap-1.5">
                    {ROOT_CAUSES.map((c) => {
                      const on = r.cause === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          disabled={!!busy}
                          onClick={() => void save({ cause: on ? null : c })}
                          className={cn(
                            "rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-60",
                            on
                              ? "border-[var(--brand-300)] bg-[var(--surface-brand-soft)] text-[var(--brand-700)]"
                              : "border-[var(--border-2)] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
                          )}
                        >
                          {CAUSE_LABEL[c]}
                        </button>
                      );
                    })}
                  </div>
                  {r.cause ? (
                    <p className="mt-2 flex gap-2 rounded-[10px] border border-[var(--brand-100)] bg-[var(--surface-brand-soft)] px-3.5 py-2.5 text-xs leading-[1.5] text-[var(--text-2)]">
                      <WrenchScrewdriverIcon aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brand-700)]" />
                      {CAUSE_FIX[r.cause]}
                    </p>
                  ) : null}
                </Section>

                <Section label="Note">
                  <textarea
                    aria-label="Note"
                    value={note}
                    rows={2}
                    maxLength={1000}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onBlur={() => noteDraft !== null && noteDraft !== (r.note ?? "") && void save({ note: noteDraft })}
                    placeholder="What you changed, or what to watch for"
                    className="app-input-compact w-full resize-none py-2"
                  />
                </Section>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-2)] pt-4">
                  <p className="text-xs text-[var(--text-4)]">
                    {r.status === "resolved" ? `Resolved${r.resolvedBy ? ` by ${r.resolvedBy}` : ""}${r.resolvedAt ? ` ${formatRelative(r.resolvedAt)}` : ""}` : "Waiting for review"}
                  </p>
                  {r.status === "resolved" ? (
                    <Button type="button" variant="secondary" size="sm" loading={busy === "status"} onClick={() => void save({ status: "open" }, "Reopened")}>
                      Reopen
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      loading={busy !== null && busy.includes("status")}
                      onClick={() => void save({ status: "resolved", ...(noteDraft !== null ? { note: noteDraft } : {}) }, "Resolved")}
                    >
                      <CheckCircleIcon aria-hidden className="h-4 w-4" />
                      Resolve
                    </Button>
                  )}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
