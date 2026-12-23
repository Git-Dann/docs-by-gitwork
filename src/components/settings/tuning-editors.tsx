"use client";

/**
 * Tune Dispatch, the second slice (§305), after Afterdesk's "Depot · Tuning": Vocabulary, Answer
 * rules and Approved answers are edited as a DRAFT, checked with Test questions, then Published.
 * Live Dispatch reads only the latest published version, so nothing here changes an answer until
 * someone presses Publish; an earlier version can be put back in the draft from History.
 *
 * Every editor saves the whole draft (PUT /api/dispatch/tuning/config) and gets the new state back,
 * so the publish bar's count of changes is always the server's.
 */

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUturnLeftIcon, BeakerIcon, CheckCircleIcon, PencilSquareIcon, PlayIcon, PlusIcon, TrashIcon, XCircleIcon } from "@heroicons/react/24/outline";
import { SettingsCard } from "@/components/settings/settings-card";
import { ClientSelect } from "@/components/settings/knowledge-library";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { cn, formatRelative } from "@/lib/format";
import { Markdown } from "@/lib/markdown";
import {
  APPROVED_MAX,
  CUSTOM_RULES_MAX,
  approvedClashes,
  FIND_FROM,
  RULE_LABEL,
  RULE_TEXT,
  TEST_MAX,
  VOCAB_MAX,
  matchesFind,
  newId,
  parseVocabPaste,
  previewMatches,
  suggestMustInclude,
  testPhraseProblems,
  vocabClashes,
  vocabToText,
  tuningPromptBlock,
  type AnswerRules,
  type ApprovedAnswer,
  type ChangeItem,
  type ConfigChanges,
  type TuningConfig,
  type VocabEntry,
} from "@/lib/dispatch/tuning-config";

export interface TuningStateReply {
  draft: TuningConfig;
  live: { version: number; publishedAt: string; by: string | null; note: string | null } | null;
  changes: ConfigChanges;
  changeList?: ChangeItem[];
  history: { version: number; publishedAt: string; by: string | null; note: string | null; changes?: ChangeItem[] }[];
  tests: { total: number; passedOnDraft: number; ranOnDraft: number };
  approvedUse?: Record<string, { count: number; lastAt: string }>;
  liveApprovedIds?: string[];
}

/** "Used 3 times in 90 days · last 2d ago", or that it hasn't been (§307). Live answers only. */
export function approvedUseLine(use: { count: number; lastAt: string } | undefined, live: boolean): string {
  if (!live) return "Not live yet: publish to use it";
  if (!use?.count) return "Not used in the last 90 days";
  return `Used ${use.count === 1 ? "once" : `${use.count} times`} in 90 days · last ${formatRelative(use.lastAt)}`;
}

export interface TestRow {
  id: string;
  question: string;
  client: { id: string; name: string } | null;
  mustInclude: string[];
  mustNotInclude: string[];
  lastRunAt: string | null;
  lastRanOn: string | null;
  lastPassed: boolean | null;
  lastAnswer: string | null;
  lastDetail: { missing: string[]; unwanted: string[] } | null;
}

export const CONFIG_KEY = ["dispatch-tuning-config"] as const;
export const TESTS_KEY = ["dispatch-tuning-tests"] as const;
const JSON_HEADERS = { "Content-Type": "application/json" };
const MONO = { fontFamily: "var(--font-mono)" } as const;

export function useTuningState() {
  return useQuery({ queryKey: CONFIG_KEY, queryFn: () => apiFetch<TuningStateReply>("/api/dispatch/tuning/config"), staleTime: 15_000 });
}

/** Saves run one at a time, across every editor on the page. */
let saving: Promise<unknown> = Promise.resolve();

/** Run `job` after every save already queued, and hold later saves until it's done (§311). */
function queued<T>(job: () => Promise<T>): Promise<T> {
  const run = saving.then(job);
  saving = run.catch(() => undefined);
  return run;
}

/**
 * Saves the draft. `update` is applied to the LATEST draft in the cache when the save's turn
 * comes, not to what the editor last rendered, so two quick edits (two switches, two deletes)
 * both land instead of the second undoing the first.
 */
export function useSaveDraft() {
  const queryClient = useQueryClient();
  const toast = useToast();
  return (update: (draft: TuningConfig) => TuningConfig, done?: string): Promise<boolean> => {
    return queued(async () => {
      const current = queryClient.getQueryData<TuningStateReply>(CONFIG_KEY)?.draft;
      if (!current) return false;
      try {
        const out = await apiFetch<TuningStateReply>("/api/dispatch/tuning/config", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ config: update(current) }) });
        queryClient.setQueryData(CONFIG_KEY, out);
        if (done) toast.success(done);
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "That didn't save.");
        return false;
      }
    });
  };
}

// ─── Publish bar ─────────────────────────────────────────────────────────────

function changeLine(c: ConfigChanges): string {
  const parts = [
    c.vocabulary ? `${c.vocabulary} vocabulary` : null,
    c.rules ? `${c.rules} ${c.rules === 1 ? "rule" : "rules"}` : null,
    c.approved ? `${c.approved} approved ${c.approved === 1 ? "answer" : "answers"}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

/** "3 of 4 tests pass on the draft", or how many haven't been run on it yet. */
export function testLine(t: { total: number; ranOnDraft: number; passedOnDraft: number }): string {
  const plural = (n: number) => (n === 1 ? "test" : "tests");
  if (t.ranOnDraft === 0) return `${t.total} ${plural(t.total)} not run on this draft`;
  const pass = `${t.passedOnDraft} of ${t.ranOnDraft} ${plural(t.ranOnDraft)} pass on the draft`;
  return t.ranOnDraft < t.total ? `${pass}, ${t.total - t.ranOnDraft} not run` : pass;
}

/**
 * What the draft tells Dispatch (§310): the exact block its vocabulary and rules become, and a
 * box to try a question against the approved answers. Nothing is sent anywhere: it's worked out
 * here, from the draft, with the same functions Dispatch uses.
 */
export function PreviewDialog({ open, onClose, config, clientName }: { open: boolean; onClose: () => void; config: TuningConfig; clientName?: (id: string) => string | null }) {
  const [question, setQuestion] = useState("");
  const block = tuningPromptBlock(config);
  const matches = question.trim() ? previewMatches(config, question) : [];
  return (
    <Modal open={open} onClose={onClose} title="What Dispatch is told" panelClassName="w-full max-w-[640px]">
      <div className="max-h-[calc(100dvh-140px)] space-y-5 overflow-y-auto p-5">
        <section>
          <p className="text-sm text-[var(--text-2)]">
            From this draft, added to Dispatch&apos;s own instructions. Its rules on privacy and access always come first.
          </p>
          {block ? (
            <pre className="mt-3 max-h-[320px] overflow-auto whitespace-pre-wrap rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3.5 py-3 font-mono text-xs leading-5 text-[var(--text-1)]">
              {block}
            </pre>
          ) : (
            <p className="mt-3 rounded-[10px] border border-[var(--border-2)] px-3.5 py-3 text-sm text-[var(--text-3)]">
              Nothing yet. Add vocabulary or switch on an answer rule and it shows here.
            </p>
          )}
        </section>
        <section>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--text-2)]">Try a question</span>
            <input value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} placeholder="What's our day rate?" className="app-input-compact w-full" />
          </label>
          {question.trim() ? (
            matches.length ? (
              <ul className="mt-3 divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
                {matches.map((m) => (
                  <li key={m.answer.id} className="px-3.5 py-2.5">
                    <span className="block text-sm font-medium text-[var(--text-1)]">{m.answer.question}</span>
                    <span className="mt-0.5 block text-xs text-[var(--text-4)]">
                      {Math.round(m.score * 100)}% alike · {m.answer.clientId ? (clientName?.(m.answer.clientId) ?? "One client") : "Every client"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-[var(--text-3)]">No approved answer matches. Dispatch would work this one out itself.</p>
            )
          ) : (
            <p className="mt-2 text-xs text-[var(--text-4)]">Shows which approved answers this question would bring in. At most two are given to Dispatch, for the client the chat is about.</p>
          )}
        </section>
      </div>
    </Modal>
  );
}

const AREA_LABEL: Record<ChangeItem["area"], string> = { vocabulary: "Vocabulary", rules: "Answer rules", approved: "Approved answers" };
const KIND_LABEL: Record<ChangeItem["kind"], string> = { added: "Added", removed: "Removed", edited: "Edited", on: "On", off: "Off" };
const KIND_TONE: Record<ChangeItem["kind"], string> = {
  added: "text-[var(--success-text)]",
  on: "text-[var(--success-text)]",
  removed: "text-[var(--danger-500)]",
  off: "text-[var(--danger-500)]",
  edited: "text-[var(--text-3)]",
};

/** Every change the draft makes, grouped by area (§312), so a publish can be read before it goes live. */
export function ChangeListView({ items }: { items: ChangeItem[] }) {
  const areas = (["vocabulary", "rules", "approved"] as const).filter((a) => items.some((i) => i.area === a));
  return (
    <div className="max-h-[40dvh] space-y-3 overflow-y-auto rounded-[10px] border border-[var(--border-2)] px-3.5 py-3">
      {areas.map((area) => (
        <div key={area}>
          <p className="text-xs font-medium text-[var(--text-2)]">{AREA_LABEL[area]}</p>
          <ul className="mt-1 space-y-1">
            {items
              .filter((i) => i.area === area)
              .map((i, n) => (
                <li key={`${i.kind}-${n}`} className="flex min-w-0 gap-2 text-sm">
                  <span className={cn("w-16 shrink-0 text-xs font-medium leading-5", KIND_TONE[i.kind])}>{KIND_LABEL[i.kind]}</span>
                  <span className="min-w-0 break-words text-[var(--text-1)]">{i.label}</span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function PublishBar({ state, clientName }: { state: TuningStateReply; clientName?: (id: string) => string | null }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [previewing, setPreviewing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shownVersion, setShownVersion] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { changes, live, tests } = state;
  // The test list, only once the publish dialog is open, so it can offer to run them (§314).
  const testList = useQuery({ queryKey: TESTS_KEY, queryFn: () => apiFetch<{ tests: TestRow[] }>("/api/dispatch/tuning/tests"), staleTime: 15_000, enabled: publishing && tests.total > 0 });
  const { run: runTests, running } = useRunTests();
  const pending = changes.total > 0;

  async function publish() {
    setBusy(true);
    try {
      const out = await apiFetch<TuningStateReply>("/api/dispatch/tuning/publish", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ note: note.trim() || null }) });
      queryClient.setQueryData(CONFIG_KEY, out);
      toast.success(`Published as version ${out.live?.version ?? ""}. Dispatch uses it from the next question.`);
      setPublishing(false);
      setNote("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't publish.");
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    setBusy(true);
    try {
      // In the save queue, so an edit still saving can't land after the discard and bring the
      // old draft back, and the draft kept for Undo includes it (§311).
      const { before, after } = await queued(async () => {
        const prior = queryClient.getQueryData<TuningStateReply>(CONFIG_KEY)?.draft ?? state.draft;
        const out = await apiFetch<TuningStateReply>("/api/dispatch/tuning/discard", { method: "POST", headers: JSON_HEADERS });
        queryClient.setQueryData(CONFIG_KEY, out);
        return { before: prior, after: out.draft };
      });
      toast.undo(live ? `Draft discarded. Back to version ${live.version}.` : "Draft discarded.", () =>
        queued(async () => {
          // Only if nothing has been edited since: putting the whole old draft back would wipe it.
          const now = queryClient.getQueryData<TuningStateReply>(CONFIG_KEY)?.draft;
          if (JSON.stringify(now) !== JSON.stringify(after)) throw new Error("The draft has changed since it was discarded.");
          const back = await apiFetch<TuningStateReply>("/api/dispatch/tuning/config", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ config: before }) });
          queryClient.setQueryData(CONFIG_KEY, back);
        }),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't discard.");
    } finally {
      setBusy(false);
    }
  }

  async function restore(version: number) {
    setBusy(true);
    try {
      const out = await apiFetch<TuningStateReply>("/api/dispatch/tuning/restore", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ version }) });
      queryClient.setQueryData(CONFIG_KEY, out);
      toast.success(`Version ${version} is back in the draft. Publish it to make it live.`);
      setHistoryOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't restore.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-[10px] border px-4 py-3",
        pending ? "border-[var(--brand-100)] bg-[var(--surface-brand-soft)]" : "border-[var(--border-2)] bg-[var(--surface-0)]",
      )}
    >
      <div className="min-w-0 text-sm">
        <p className="font-medium text-[var(--text-1)]">
          {pending ? `Draft: ${changes.total} ${changes.total === 1 ? "change" : "changes"} not live yet` : live ? `Live: version ${live.version}` : "Nothing published yet"}
        </p>
        <p className="mt-0.5 text-xs text-[var(--text-3)]">
          {pending ? changeLine(changes) : live ? `Published ${formatRelative(live.publishedAt)}${live.by ? ` by ${live.by}` : ""}${live.note ? ` · ${live.note}` : ""}` : "Edits here stay in a draft until you publish them."}
          {tests.total ? ` · ${testLine(tests)}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="tertiary" size="sm" onClick={() => setPreviewing(true)}>
          Preview
        </Button>
        {pending ? (
          <Button type="button" variant="tertiary" size="sm" onClick={discard} disabled={busy}>
            Discard
          </Button>
        ) : null}
        {state.history.length ? (
          <Button type="button" variant="tertiary" size="sm" onClick={() => setHistoryOpen(true)}>
            History
          </Button>
        ) : null}
        <Button type="button" variant="primary" size="sm" disabled={!pending} onClick={() => setPublishing(true)}>
          Publish
        </Button>
      </div>

      <PreviewDialog open={previewing} onClose={() => setPreviewing(false)} config={state.draft} clientName={clientName} />

      <Modal open={publishing} onClose={() => setPublishing(false)} title="Publish the draft" panelClassName="w-full max-w-[480px]">
        <div className="space-y-4 p-5">
          <p className="text-sm text-[var(--text-2)]">
            Dispatch starts using it from the next question: {changeLine(changes)}.
          </p>
          {state.changeList?.length ? <ChangeListView items={state.changeList} /> : null}
          {tests.total && tests.passedOnDraft < tests.total ? (
            <p className="rounded-[10px] bg-[var(--warning-50)] px-3.5 py-2.5 text-xs text-[var(--text-1)]">
              {tests.ranOnDraft < tests.total
                ? `${tests.total - tests.ranOnDraft} of ${tests.total} test questions haven't been run on this draft.`
                : `${tests.total - tests.passedOnDraft} of ${tests.total} test questions fail on this draft.`}{" "}
              You can still publish.
              {testList.data?.tests.length ? (
                <Button
                  type="button"
                  variant="tertiary"
                  size="sm"
                  className="ml-1 align-baseline"
                  disabled={running.length > 0 || busy}
                  loading={running.length > 0}
                  onClick={() => void runTests(testList.data!.tests.map((t) => t.id))}
                >
                  {running.length ? `Running… ${testList.data.tests.length - running.length} of ${testList.data.tests.length}` : `Run all ${testList.data.tests.length} now`}
                </Button>
              ) : null}
            </p>
          ) : null}
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--text-2)]">What changed (optional)</span>
            <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Added the SOW terms" className="app-input-compact w-full" />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setPublishing(false)}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" loading={busy} disabled={running.length > 0} onClick={() => void publish()}>
              Publish
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="Published versions" panelClassName="w-full max-w-[520px]">
        <div className="max-h-[calc(100dvh-140px)] overflow-y-auto p-5">
          <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
            {state.history.map((h, i) => (
              <li key={h.version} className="px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--text-1)]">
                      Version {h.version}
                      {i === 0 ? <span className="ml-2 text-xs font-normal text-[var(--success-text)]">Live</span> : null}
                    </span>
                    <span className="block truncate text-xs text-[var(--text-4)]">
                      {formatRelative(h.publishedAt)}
                      {h.by ? ` · ${h.by}` : ""}
                      {h.note ? ` · ${h.note}` : ""}
                    </span>
                  </span>
                  <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={() => void restore(h.version)}>
                    <ArrowUturnLeftIcon aria-hidden className="h-3.5 w-3.5" />
                    Put in draft
                  </Button>
                </div>
                {/* What this version changed from the one before it (§317). */}
                {h.changes ? (
                  h.changes.length ? (
                    <>
                      <button
                        type="button"
                        className="mt-1 text-xs font-medium text-[var(--brand-700)] hover:underline"
                        aria-expanded={shownVersion === h.version}
                        onClick={() => setShownVersion(shownVersion === h.version ? null : h.version)}
                      >
                        {shownVersion === h.version ? "Hide changes" : `${h.changes.length} ${h.changes.length === 1 ? "change" : "changes"}`}
                      </button>
                      {shownVersion === h.version ? (
                        <div className="mt-2">
                          <ChangeListView items={h.changes} />
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <span className="mt-1 block text-xs text-[var(--text-4)]">No changes from the version before</span>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    </div>
  );
}

// ─── Shared bits ─────────────────────────────────────────────────────────────

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-[10px] border border-dashed border-[var(--border-2)] px-4 py-6 text-center text-sm text-[var(--text-3)]">{children}</p>;
}

/** The Find box a long list gets (§316), with how many rows it is showing. */
function FindBox({ value, onChange, label, shown, total }: { value: string; onChange: (v: string) => void; label: string; shown: number; total: number }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} className="app-input-compact w-full sm:w-64" />
      {value.trim() ? (
        <span className="text-xs text-[var(--text-4)]" aria-live="polite">
          {shown} of {total}
        </span>
      ) : null}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-[var(--text-2)]">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-[var(--text-4)]">{hint}</span> : null}
    </label>
  );
}

function RowActions({ onEdit, onDelete, name }: { onEdit: () => void; onDelete: () => void; name: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Button type="button" variant="tertiary" size="icon-sm" aria-label={`Edit ${name}`} onClick={onEdit}>
        <PencilSquareIcon aria-hidden className="h-4 w-4" />
      </Button>
      <Button type="button" variant="tertiary" size="icon-sm" aria-label={`Delete ${name}`} onClick={onDelete}>
        <TrashIcon aria-hidden className="h-4 w-4" />
      </Button>
    </span>
  );
}

const splitList = (s: string) =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

// ─── Vocabulary ──────────────────────────────────────────────────────────────

export function VocabularyEditor({ config }: { config: TuningConfig }) {
  const save = useSaveDraft();
  const [editing, setEditing] = useState<VocabEntry | "new" | null>(null);
  const [pasting, setPasting] = useState(false);
  const [find, setFind] = useState("");
  const list = config.vocabulary;
  const finding = list.length > FIND_FROM;
  const shown = finding ? list.filter((v) => matchesFind(find, [v.term, v.meaning, ...v.aliases])) : list;
  const clashes = vocabClashes(list);
  const toast = useToast();

  // Copy as a list (§318): the same format Paste a list reads, to edit elsewhere and paste back.
  async function copyList() {
    try {
      await navigator.clipboard.writeText(vocabToText(list));
      toast.success(`Copied ${list.length} ${list.length === 1 ? "term" : "terms"}`);
    } catch {
      toast.error("Couldn't copy: your browser didn't allow it");
    }
  }

  return (
    <SettingsCard
      title="Vocabulary"
      description="Words your business uses and what they mean here. Dispatch reads questions with these meanings, and searches for the other names too."
      right={
        <div className="flex flex-wrap justify-end gap-2">
          {list.length ? (
            <Button type="button" variant="tertiary" size="sm" onClick={() => void copyList()}>
              Copy as a list
            </Button>
          ) : null}
          <Button type="button" variant="tertiary" size="sm" disabled={list.length >= VOCAB_MAX} onClick={() => setPasting(true)}>
            Paste a list
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={list.length >= VOCAB_MAX} onClick={() => setEditing("new")}>
            <PlusIcon aria-hidden className="h-4 w-4" />
            Add a term
          </Button>
        </div>
      }
    >
      {finding ? <FindBox value={find} onChange={setFind} label="Find a term" shown={shown.length} total={list.length} /> : null}
      {list.length && !shown.length ? (
        <Empty>No terms match &ldquo;{find.trim()}&rdquo;.</Empty>
      ) : list.length ? (
        <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
          {shown.map((v) => (
            <li key={v.id} className="flex items-start gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[var(--text-1)]">{v.term}</span>
                <span className="mt-0.5 block text-sm text-[var(--text-2)]">{v.meaning}</span>
                {v.aliases.length ? <span className="mt-1 block text-xs text-[var(--text-4)]">Also: {v.aliases.join(", ")}</span> : null}
                {/* A name two terms share points Dispatch at both (§322). */}
                {clashes[v.id]?.map((c) => (
                  <span key={c} className="mt-1 block text-xs text-[var(--warning-text)]">
                    {c}
                  </span>
                ))}
              </span>
              <RowActions
                name={v.term}
                onEdit={() => setEditing(v)}
                onDelete={() => void save((c) => ({ ...c, vocabulary: c.vocabulary.filter((x) => x.id !== v.id) }), `Took out “${v.term}”`)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No terms yet. Add the words people here use that Dispatch might not know, like “SOW” or a product&rsquo;s nickname.</Empty>
      )}
      {pasting ? (
        <VocabPasteDialog
          existing={list}
          onClose={() => setPasting(false)}
          onAdd={async (text) => {
            // Parsed again against the latest draft when the save's turn comes, so a term added
            // meanwhile is skipped rather than duplicated.
            const n = parseVocabPaste(text, list).entries.length;
            const ok = await save((c) => ({ ...c, vocabulary: [...c.vocabulary, ...parseVocabPaste(text, c.vocabulary).entries] }), `Added ${n} ${n === 1 ? "term" : "terms"} to the draft`);
            if (ok) setPasting(false);
          }}
        />
      ) : null}
      {editing ? (
        <VocabDialog
          entry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (e) => {
            const put = (l: VocabEntry[]) => (l.some((x) => x.id === e.id) ? l.map((x) => (x.id === e.id ? e : x)) : [...l, e]);
            if (await save((c) => ({ ...c, vocabulary: put(c.vocabulary) }), "Saved to the draft")) setEditing(null);
          }}
        />
      ) : null}
    </SettingsCard>
  );
}

/** Paste a list of terms (§313): a live preview of what's added and what's skipped, and why. */
export function VocabPasteDialog({ existing, onClose, onAdd }: { existing: VocabEntry[]; onClose: () => void; onAdd: (text: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const { entries, skipped } = parseVocabPaste(text, existing);
  return (
    <Modal open onClose={onClose} title="Paste a list of terms" panelClassName="w-full max-w-[600px]">
      <form
        className="max-h-[calc(100dvh-140px)] space-y-4 overflow-y-auto p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!entries.length) return;
          setBusy(true);
          await onAdd(text);
          setBusy(false);
        }}
      >
        <Field label="One term a line" hint="“SOW — Statement of work”, “SOW: …”, or rows copied from a spreadsheet (term, meaning, other names). Other names can go in brackets: “SOW (scope doc) — …”.">
          <textarea
            autoFocus
            value={text}
            rows={8}
            onChange={(e) => setText(e.target.value)}
            placeholder={"SOW (statement of work) — The signed scope for a project\nCO: Change order"}
            className="app-input-compact w-full resize-y py-2 font-mono text-xs"
          />
        </Field>
        {text.trim() ? (
          <div className="space-y-2 text-sm" aria-live="polite">
            <p className="font-medium text-[var(--text-1)]">
              {entries.length ? `${entries.length} ${entries.length === 1 ? "term" : "terms"} to add` : "Nothing to add yet"}
              {skipped.length ? ` · ${skipped.length} skipped` : ""}
            </p>
            {entries.length ? (
              <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
                {entries.slice(0, 50).map((v) => (
                  <li key={v.id} className="min-w-0 px-3.5 py-2">
                    <span className="font-medium text-[var(--text-1)]">{v.term}</span>
                    <span className="text-[var(--text-2)]"> · {v.meaning}</span>
                    {v.aliases.length ? <span className="block text-xs text-[var(--text-4)]">Also: {v.aliases.join(", ")}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {skipped.length ? (
              <ul className="space-y-1 rounded-[10px] bg-[var(--warning-50)] px-3.5 py-2.5 text-xs text-[var(--text-1)]">
                {skipped.slice(0, 20).map((k) => (
                  <li key={k.line} className="break-words">
                    Line {k.line}: {k.reason}. <span className="text-[var(--text-3)]">{k.text}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={!entries.length} loading={busy}>
            {entries.length ? `Add ${entries.length}` : "Add"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function VocabDialog({ entry, onClose, onSave }: { entry: VocabEntry | null; onClose: () => void; onSave: (e: VocabEntry) => Promise<void> }) {
  const [term, setTerm] = useState(entry?.term ?? "");
  const [meaning, setMeaning] = useState(entry?.meaning ?? "");
  const [aliases, setAliases] = useState(entry?.aliases.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const ok = term.trim() && meaning.trim();
  return (
    <Modal open onClose={onClose} title={entry ? "Edit a term" : "Add a term"} panelClassName="w-full max-w-[520px]">
      <form
        className="space-y-4 p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          setBusy(true);
          await onSave({ id: entry?.id ?? newId(), term: term.trim(), meaning: meaning.trim(), aliases: splitList(aliases).slice(0, 10) });
          setBusy(false);
        }}
      >
        <Field label="Term">
          <input autoFocus value={term} maxLength={80} onChange={(e) => setTerm(e.target.value)} placeholder="SOW" className="app-input-compact w-full" />
        </Field>
        <Field label="What it means here">
          <textarea value={meaning} maxLength={400} rows={3} onChange={(e) => setMeaning(e.target.value)} placeholder="Statement of work: the signed scope for a project, made in Docs." className="app-input-compact w-full resize-none py-2" />
        </Field>
        <Field label="Other names (optional)" hint="Separate them with commas.">
          <input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="statement of work, scope doc" className="app-input-compact w-full" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={!ok} loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Answer rules ────────────────────────────────────────────────────────────

const RULE_KEYS = ["cite", "noGuess", "flagOld", "concise", "british"] as const;

export function RulesEditor({ config }: { config: TuningConfig }) {
  const save = useSaveDraft();
  const [custom, setCustom] = useState("");
  const [editing, setEditing] = useState<{ i: number; text: string } | null>(null);
  const rules = config.rules;
  // A rule already there, case ignored (§325): a second copy says nothing new, and changes nothing.
  const has = (list: string[], text: string, except = -1) => list.some((x, i) => i !== except && x.trim().toLowerCase() === text.trim().toLowerCase());
  const duplicate = custom.trim() ? has(rules.custom, custom) : false;
  const set = (patch: (r: AnswerRules) => Partial<AnswerRules>, done?: string) => save((c) => ({ ...c, rules: { ...c.rules, ...patch(c.rules) } }), done);

  return (
    <SettingsCard title="Answer rules" description="How Dispatch answers for your business. They sit beside its own rules; where they disagree, privacy and access win.">
      <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
        {RULE_KEYS.map((k) => (
          <li key={k} className="flex items-start gap-3 px-4 py-3">
            <Switch checked={rules[k]} label={RULE_LABEL[k]} onChange={(on) => void set(() => ({ [k]: on }))} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-[var(--text-1)]">{RULE_LABEL[k]}</span>
              <span className="mt-0.5 block text-xs text-[var(--text-3)]">{k === "flagOld" ? RULE_TEXT.flagOld(rules.staleDays) : RULE_TEXT[k]}</span>
              {k === "flagOld" && rules.flagOld ? (
                <label className="mt-2 inline-flex items-center gap-2 text-xs text-[var(--text-2)]">
                  Older than
                  <select aria-label="Older than" value={rules.staleDays} onChange={(e) => {
                      const staleDays = Number(e.target.value);
                      void set(() => ({ staleDays }));
                    }} className="app-select-compact">
                    {[30, 60, 90, 180, 365].map((d) => (
                      <option key={d} value={d}>
                        {d} days
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </span>
          </li>
        ))}
      </ul>

      <h3 className="mt-5 text-sm font-semibold text-[var(--text-1)]">Your own rules</h3>
      {rules.custom.length ? (
        <ol className="mt-2 divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
          {rules.custom.map((r, i) => (
            <li key={`${i}-${r}`} className="flex items-start gap-3 px-4 py-2.5">
              <span className="mt-0.5 text-xs text-[var(--text-4)]" style={MONO}>
                {String(i + 1).padStart(2, "0")}
              </span>
              {editing?.i === i ? (
                <form
                  className="flex min-w-0 flex-1 gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const text = editing.text.trim();
                    if (!text || has(rules.custom, text, i)) return;
                    // Edits the rule at this place, if it's still the one that was opened.
                    if (await set((cur) => ({ custom: cur.custom.map((x, n) => (n === i && x === r ? text : x)) }), "Rule saved to the draft")) setEditing(null);
                  }}
                >
                  <input
                    autoFocus
                    aria-label={`Rule ${i + 1}`}
                    value={editing.text}
                    maxLength={300}
                    onChange={(e) => setEditing({ i, text: e.target.value })}
                    onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                    className="app-input-compact min-w-0 flex-1"
                  />
                  <Button type="submit" variant="secondary" size="sm" disabled={!editing.text.trim() || has(rules.custom, editing.text, i)}>
                    Save
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-sm text-[var(--text-1)]">{r}</span>
                  <Button type="button" variant="tertiary" size="icon-sm" aria-label={`Edit rule ${i + 1}`} onClick={() => setEditing({ i, text: r })}>
                    <PencilSquareIcon aria-hidden className="h-4 w-4" />
                  </Button>
                  {/* Takes out this row only, not every rule with the same words (§325). */}
                  <Button type="button" variant="tertiary" size="icon-sm" aria-label={`Delete rule ${i + 1}`} onClick={() => void set((cur) => ({ custom: cur.custom.filter((x, n) => !(n === i && x === r)) }), "Rule taken out")}>
                    <TrashIcon aria-hidden className="h-4 w-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-xs text-[var(--text-3)]">Anything else, in a sentence each. “Quote prices without VAT” or “Call clients by their first name”.</p>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const text = custom.trim();
          if (!text || duplicate) return;
          if (await set((cur) => ({ custom: has(cur.custom, text) ? cur.custom : [...cur.custom, text] }), "Rule added to the draft")) setCustom("");
        }}
      >
        <input aria-label="A new rule" value={custom} maxLength={300} onChange={(e) => setCustom(e.target.value)} placeholder="Add a rule" className="app-input-compact min-w-0 flex-1" disabled={rules.custom.length >= CUSTOM_RULES_MAX} />
        <Button type="submit" variant="secondary" size="sm" disabled={!custom.trim() || duplicate || rules.custom.length >= CUSTOM_RULES_MAX}>
          Add
        </Button>
      </form>
      {duplicate ? <p className="mt-1 text-xs text-[var(--warning-text)]">That rule is already there.</p> : null}
    </SettingsCard>
  );
}

// ─── Approved answers ────────────────────────────────────────────────────────

export function ApprovedEditor({
  config,
  clientName,
  use = {},
  liveIds,
}: {
  config: TuningConfig;
  clientName: (id: string) => string | null;
  use?: Record<string, { count: number; lastAt: string }>;
  /** Ids in the published config; null when nothing is published yet. */
  liveIds: Set<string> | null;
}) {
  const save = useSaveDraft();
  const [editing, setEditing] = useState<ApprovedAnswer | "new" | null>(null);
  const [testing, setTesting] = useState<ApprovedAnswer | null>(null);
  const [find, setFind] = useState("");
  const list = config.approved;
  const finding = list.length > FIND_FROM;
  // Live answers Dispatch hasn't been handed in 90 days (§321): candidates to reword or take out.
  const [view, setView] = useState<"all" | "unused">("all");
  const unused = liveIds ? list.filter((a) => liveIds.has(a.id) && !use[a.id]) : [];
  const viewing = view === "unused" && unused.length ? unused : list;
  const shown = finding ? viewing.filter((a) => matchesFind(find, [a.question, a.answer, a.clientId ? clientName(a.clientId) : "Every client"])) : viewing;
  const clashes = approvedClashes(list, clientName);

  return (
    <SettingsCard
      title="Approved answers"
      description="Answers a Super Admin has signed off. When a question asks the same thing, Dispatch gives this answer instead of working one out."
      right={
        <Button type="button" variant="secondary" size="sm" disabled={list.length >= APPROVED_MAX} onClick={() => setEditing("new")}>
          <PlusIcon aria-hidden className="h-4 w-4" />
          Add an answer
        </Button>
      }
    >
      {unused.length ? (
        <div className="mb-3">
          <Segmented
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: "all", label: "All", count: list.length },
              { value: "unused", label: "Not used in 90 days", count: unused.length },
            ]}
            className="max-w-full flex-wrap"
          />
        </div>
      ) : null}
      {finding ? <FindBox value={find} onChange={setFind} label="Find an answer" shown={shown.length} total={viewing.length} /> : null}
      {list.length && !shown.length ? (
        <Empty>No approved answers match &ldquo;{find.trim()}&rdquo;.</Empty>
      ) : list.length ? (
        <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
          {shown.map((a) => (
            <li key={a.id} className="flex items-start gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[var(--text-1)]">{a.question}</span>
                <span className="mt-0.5 line-clamp-2 block text-sm text-[var(--text-2)]">{a.answer}</span>
                <span className="mt-1 block text-xs text-[var(--text-4)]">
                  {a.clientId ? (clientName(a.clientId) ?? "One client") : "Every client"} · {approvedUseLine(use[a.id], liveIds?.has(a.id) ?? false)}
                </span>
                {/* Two answers to one question: say so, rather than leave Dispatch to pick (§324). */}
                {clashes[a.id]?.map((c, n) => (
                  <span key={`${n}-${c}`} className="mt-1 block text-xs text-[var(--warning-text)]">
                    {c}
                  </span>
                ))}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <Button type="button" variant="tertiary" size="sm" aria-label={`Make a test from ${a.question}`} title="Make a test" onClick={() => setTesting(a)}>
                  <BeakerIcon aria-hidden className="h-4 w-4" />
                  {/* Icon only on a phone, so the question keeps its width. */}
                  <span className="hidden sm:inline">Make a test</span>
                </Button>
                <RowActions name={a.question} onEdit={() => setEditing(a)} onDelete={() => void save((c) => ({ ...c, approved: c.approved.filter((x) => x.id !== a.id) }), "Answer taken out")} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No approved answers yet. Add one here, or from a rated answer in the Answer audit.</Empty>
      )}
      {testing ? (
        // A test from an approved answer (§315): its question and client, and the facts in its answer to look for.
        <TestDialog test={null} initial={{ question: testing.question, clientId: testing.clientId, mustInclude: suggestMustInclude(testing.answer) }} onClose={() => setTesting(null)} />
      ) : null}
      {editing ? (
        <ApprovedDialog
          entry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (e) => {
            const put = (l: ApprovedAnswer[]) => (l.some((x) => x.id === e.id) ? l.map((x) => (x.id === e.id ? e : x)) : [...l, e]);
            if (await save((c) => ({ ...c, approved: put(c.approved) }), "Saved to the draft")) setEditing(null);
          }}
        />
      ) : null}
    </SettingsCard>
  );
}

export function ApprovedDialog({
  entry,
  onClose,
  onSave,
  title,
}: {
  entry: Partial<ApprovedAnswer> | null;
  onClose: () => void;
  onSave: (e: ApprovedAnswer) => Promise<void>;
  title?: string;
}) {
  const [question, setQuestion] = useState(entry?.question ?? "");
  const [answer, setAnswer] = useState(entry?.answer ?? "");
  const [clientId, setClientId] = useState<string | null>(entry?.clientId ?? null);
  const [busy, setBusy] = useState(false);
  const ok = question.trim() && answer.trim();
  return (
    <Modal open onClose={onClose} title={title ?? (entry?.id ? "Edit an approved answer" : "Add an approved answer")} panelClassName="w-full max-w-[600px]">
      <form
        className="max-h-[calc(100dvh-140px)] space-y-4 overflow-y-auto p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          setBusy(true);
          await onSave({ id: entry?.id ?? newId(), question: question.trim().slice(0, 300), answer: answer.trim().slice(0, 4000), clientId });
          setBusy(false);
        }}
      >
        <Field label="The question" hint="Write it the way people ask it. Questions that mean the same thing find it too.">
          <input autoFocus value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} placeholder="What's our day rate?" className="app-input-compact w-full" />
        </Field>
        <Field label="The answer">
          <textarea value={answer} maxLength={4000} rows={6} onChange={(e) => setAnswer(e.target.value)} className="app-input-compact w-full resize-y py-2" />
        </Field>
        <Field label="For">
          <ClientSelect value={clientId} onChange={setClientId} className="w-full" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={!ok} loading={busy}>
            Save to the draft
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Test questions ──────────────────────────────────────────────────────────

/**
 * Runs test questions on the draft, one call each so results land as they come, then refreshes
 * the publish bar's counts. Shared by the tests list and the publish dialog (§314).
 */
export function useRunTests() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [running, setRunning] = useState<string[]>([]);

  async function run(ids: string[]) {
    setRunning(ids);
    let passed = 0;
    for (const id of ids) {
      try {
        const out = await apiFetch<{ test: TestRow }>(`/api/dispatch/tuning/tests/${id}/run`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ on: "draft" }) });
        queryClient.setQueryData<{ tests: TestRow[] }>(TESTS_KEY, (old) => (old ? { tests: old.tests.map((t) => (t.id === id ? out.test : t)) } : old));
        if (out.test.lastPassed) passed++;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "That test didn't run.");
      }
      setRunning((r) => r.filter((x) => x !== id));
    }
    await queryClient.invalidateQueries({ queryKey: CONFIG_KEY });
    if (ids.length > 1) toast.success(`${passed} of ${ids.length} pass on the draft`);
  }

  return { run, running };
}

export function TestsEditor() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: TESTS_KEY, queryFn: () => apiFetch<{ tests: TestRow[] }>("/api/dispatch/tuning/tests"), staleTime: 15_000 });
  const [editing, setEditing] = useState<TestRow | "new" | null>(null);
  const { run, running } = useRunTests();
  const [openId, setOpenId] = useState<string | null>(null);
  const tests = q.data?.tests ?? [];
  const [find, setFind] = useState("");
  const finding = tests.length > FIND_FROM;
  const shown = finding ? tests.filter((t) => matchesFind(find, [t.question, t.client?.name ?? "Any client", ...t.mustInclude, ...t.mustNotInclude])) : tests;
  // The ones that didn't pass last time they ran (§320), to check a fix without running them all.
  const failing = tests.filter((t) => t.lastPassed === false);

  async function remove(t: TestRow) {
    try {
      await apiFetch(`/api/dispatch/tuning/tests/${t.id}`, { method: "DELETE" });
      queryClient.setQueryData<{ tests: TestRow[] }>(TESTS_KEY, (old) => ({ tests: (old?.tests ?? []).filter((x) => x.id !== t.id) }));
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY });
      toast.success("Test taken out");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't delete.");
    }
  }

  const open = openId ? tests.find((t) => t.id === openId) : null;

  return (
    <SettingsCard
      title="Test questions"
      description="Questions Dispatch should always get right. Run them on the draft before you publish: each one asks Dispatch for real, then leaves no chat behind."
      right={
        <span className="flex flex-wrap justify-end gap-2">
          {failing.length && failing.length < tests.length ? (
            <Button type="button" variant="tertiary" size="sm" disabled={running.length > 0} onClick={() => void run(failing.map((t) => t.id))}>
              Run {failing.length} that failed
            </Button>
          ) : null}
          {tests.length ? (
            <Button type="button" variant="secondary" size="sm" disabled={running.length > 0} loading={running.length > 1} onClick={() => void run(tests.map((t) => t.id))}>
              <PlayIcon aria-hidden className="h-4 w-4" />
              Run all
            </Button>
          ) : null}
          <Button type="button" variant="secondary" size="sm" disabled={tests.length >= TEST_MAX} onClick={() => setEditing("new")}>
            <PlusIcon aria-hidden className="h-4 w-4" />
            Add a test
          </Button>
        </span>
      }
    >
      {q.isLoading ? (
        <LoadingState label="Loading the tests…" variant="block" />
      ) : tests.length ? (
        <>
          {finding ? <FindBox value={find} onChange={setFind} label="Find a test" shown={shown.length} total={tests.length} /> : null}
          {!shown.length ? <Empty>No tests match &ldquo;{find.trim()}&rdquo;.</Empty> : null}
          <ul className={cn("divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]", !shown.length && "hidden")}>
          {shown.map((t) => (
            <li key={t.id} className="flex items-start gap-3 px-4 py-3">
              <TestMark test={t} running={running.includes(t.id)} />
              <button type="button" onClick={() => setOpenId(t.id)} className="min-w-0 flex-1 text-left" disabled={!t.lastAnswer}>
                <span className="block text-sm font-medium text-[var(--text-1)]">{t.question}</span>
                <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-[var(--text-4)]">
                  <span>{t.client?.name ?? "Any client"}</span>
                  {t.mustInclude.length ? <span>· Must say: {t.mustInclude.join(", ")}</span> : null}
                  {t.mustNotInclude.length ? <span>· Must not say: {t.mustNotInclude.join(", ")}</span> : null}
                  {t.lastRunAt ? (
                    <span>
                      · Ran on {t.lastRanOn === "draft" ? "the draft" : t.lastRanOn} {formatRelative(t.lastRunAt)}
                    </span>
                  ) : (
                    <span>· Not run yet</span>
                  )}
                </span>
                {t.lastPassed === false && t.lastDetail && (t.lastDetail.missing.length || t.lastDetail.unwanted.length) ? (
                  <span className="mt-1 block text-xs text-[var(--warning-text)]">
                    {t.lastDetail.missing.length ? `Didn't say: ${t.lastDetail.missing.join(", ")}` : ""}
                    {t.lastDetail.missing.length && t.lastDetail.unwanted.length ? " · " : ""}
                    {t.lastDetail.unwanted.length ? `Said: ${t.lastDetail.unwanted.join(", ")}` : ""}
                  </span>
                ) : null}
              </button>
              <span className="flex shrink-0 items-center gap-1">
                <Button type="button" variant="tertiary" size="icon-sm" aria-label={`Run ${t.question}`} disabled={running.length > 0} onClick={() => void run([t.id])}>
                  <PlayIcon aria-hidden className="h-4 w-4" />
                </Button>
                <RowActions name={t.question} onEdit={() => setEditing(t)} onDelete={() => void remove(t)} />
              </span>
            </li>
          ))}
          </ul>
        </>
      ) : (
        <Empty>No test questions yet. Add the questions people ask most, and what a right answer must say.</Empty>
      )}
      {editing ? <TestDialog test={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {open?.lastAnswer ? (
        <Modal open onClose={() => setOpenId(null)} title={open.lastPassed ? "Passed" : "Didn't pass"} panelClassName="w-full max-w-[640px]">
          <div className="max-h-[calc(100dvh-140px)] space-y-3 overflow-y-auto p-5">
            <p className="text-sm font-medium text-[var(--text-1)]">{open.question}</p>
            <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3.5 py-2.5 text-sm leading-6 text-[var(--text-1)]">
              <Markdown compact className="space-y-2">
                {open.lastAnswer}
              </Markdown>
            </div>
          </div>
        </Modal>
      ) : null}
    </SettingsCard>
  );
}

function TestMark({ test, running }: { test: TestRow; running: boolean }) {
  if (running) return <span aria-label="Running" className="mt-0.5 inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-[var(--border-1)] border-t-[var(--brand-700)]" />;
  if (test.lastPassed === true) return <CheckCircleIcon aria-label="Passed" className="mt-0.5 h-5 w-5 shrink-0 text-[var(--success-text)]" />;
  if (test.lastPassed === false) return <XCircleIcon aria-label="Didn't pass" className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warning-text)]" />;
  return <span aria-label="Not run" className="mt-0.5 inline-block h-5 w-5 shrink-0 rounded-full border-2 border-dashed border-[var(--border-1)]" />;
}

export function TestDialog({ test, initial, onClose }: { test: TestRow | null; initial?: { question: string; clientId: string | null; mustInclude?: string[] }; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [question, setQuestion] = useState(test?.question ?? initial?.question ?? "");
  const [clientId, setClientId] = useState<string | null>(test?.client?.id ?? initial?.clientId ?? null);
  const [must, setMust] = useState(test?.mustInclude.join(", ") ?? initial?.mustInclude?.join(", ") ?? "");
  const [mustNot, setMustNot] = useState(test?.mustNotInclude.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  // A phrase in both lists can never pass; past ten, phrases are dropped (§323).
  const problems = testPhraseProblems(splitList(must), splitList(mustNot));
  const contradicts = problems.some((p) => p.includes("both lists"));
  const ok = question.trim().length >= 3 && !contradicts;

  async function submit() {
    setBusy(true);
    const body = { question: question.trim().slice(0, 500), clientId, mustInclude: splitList(must).slice(0, 10), mustNotInclude: splitList(mustNot).slice(0, 10) };
    try {
      await apiFetch(test ? `/api/dispatch/tuning/tests/${test.id}` : "/api/dispatch/tuning/tests", { method: test ? "PATCH" : "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      await Promise.all([queryClient.invalidateQueries({ queryKey: TESTS_KEY }), queryClient.invalidateQueries({ queryKey: CONFIG_KEY })]);
      toast.success(test ? "Test saved" : "Test added");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={test ? "Edit a test question" : "Add a test question"} panelClassName="w-full max-w-[560px]">
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) void submit();
        }}
      >
        <Field label="Question">
          <textarea autoFocus value={question} maxLength={500} rows={2} onChange={(e) => setQuestion(e.target.value)} placeholder="When is the next release for Acme?" className="app-input-compact w-full resize-none py-2" />
        </Field>
        <Field label="Asked in" hint="Dispatch answers as it would in this client's chat.">
          <ClientSelect value={clientId} onChange={setClientId} className="w-full" />
        </Field>
        <Field label="A right answer must say" hint="Words or phrases, separated by commas. Leave empty to only check it answers.">
          <input value={must} onChange={(e) => setMust(e.target.value)} placeholder="v2.4, 12 January" className="app-input-compact w-full" />
        </Field>
        <Field label="It must not say (optional)">
          <input value={mustNot} onChange={(e) => setMustNot(e.target.value)} placeholder="I don't know" className="app-input-compact w-full" />
        </Field>
        {problems.length ? (
          <ul role="alert" className="space-y-1 text-xs text-[var(--warning-text)]">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={!ok} loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
