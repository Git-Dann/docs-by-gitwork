"use client";

/**
 * "Draft with Dispatch" (Dec 2026): one click writes a task's description or acceptance criteria
 * from the task, its card, the client's code, Drive and wiki. On Claude Haiku, a fraction of a
 * cent a draft (src/lib/dispatch/draft.ts).
 *
 * Out of the way on purpose: a small text button that only shows for people who have Dispatch,
 * nothing runs until it's pressed, nothing is saved without a second click, and "nothing to go on"
 * is one quiet line that can be dismissed, never a modal or a red error.
 */

import { useState } from "react";
import { ArrowPathIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { DispatchIcon } from "@/components/dispatch/dispatch-icon";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/motion/spinner";
import { Markdown } from "@/lib/markdown";
import { cn } from "@/lib/format";
import { useDispatchAvailable, useDispatchDraft, type DraftRequest, type DraftResult } from "@/hooks/use-dispatch";

type Outcome = Extract<DraftResult, { kind: "draft" }> | { kind: "note"; text: string };

/**
 * The draft state for one field: the button, and what came back. `request` is read when the
 * button is pressed, so it always carries what's on screen at that moment.
 */
export function useFieldDraft(request: () => DraftRequest) {
  const available = useDispatchAvailable();
  const draft = useDispatchDraft();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function run() {
    setOutcome(null);
    try {
      const res = await draft.mutateAsync(request());
      setOutcome(res.kind === "draft" ? res : { kind: "note", text: res.reason });
    } catch (e) {
      setOutcome({ kind: "note", text: e instanceof Error ? e.message : "Dispatch couldn't draft this just now." });
    }
  }

  return { available, pending: draft.isPending, outcome, run, clear: () => setOutcome(null) };
}

export type FieldDraft = ReturnType<typeof useFieldDraft>;

/** Past this, a field is already written: "Improve with Dispatch" would only be in the way. */
export const WELL_WRITTEN_CHARS = 240;

/**
 * The quiet trigger: Dispatch's icon + a few words. It only shows when it can help:
 * - the person has Dispatch,
 * - Dispatch has something besides the title to work from (`ready`, from useDraftReadiness: the
 *   card, notes, the call, the client's code or Drive…), and
 * - the field isn't already properly written (under WELL_WRITTEN_CHARS).
 * Otherwise it renders nothing at all: no disabled button, no hint, nothing to read past.
 */
export function DraftButton({
  state,
  text,
  ready,
  from = [],
  className,
}: {
  state: FieldDraft;
  /** What's in the field now. With words in it, Dispatch builds on them ("Improve"). */
  text?: string | null;
  ready: boolean;
  /** What it would draft from, in plain words, for the tooltip. */
  from?: string[];
  className?: string;
}) {
  const filled = (text ?? "").trim();
  // Stay visible while a draft is running or showing, whatever else changed meanwhile.
  const busy = state.pending || Boolean(state.outcome);
  if (!state.available || (!busy && (!ready || filled.length >= WELL_WRITTEN_CHARS))) return null;
  const source = from.length ? ` from ${from.join(", ").replace(/, ([^,]*)$/, " and $1")}` : "";
  return (
    <button
      type="button"
      onClick={() => void state.run()}
      disabled={state.pending}
      title={filled ? `Dispatch builds on what's here${source}` : `Dispatch drafts this${source}`}
      className={cn(
        "inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-xs font-medium text-[var(--brand-700)] transition hover:bg-[var(--surface-brand)] disabled:opacity-70",
        className,
      )}
    >
      {state.pending ? <Spinner size="xs" tone="brand" /> : <DispatchIcon className="h-3.5 w-3.5" />}
      {state.pending ? "Drafting…" : filled ? "Improve with Dispatch" : "Draft with Dispatch"}
    </button>
  );
}

/**
 * What came back. A draft shows as a preview with Use / Try again / Discard; "nothing to go on"
 * is a one-line note. Renders nothing until the button has been pressed.
 */
export function DraftOutcome({
  state,
  onUse,
  useLabel = "Use this",
  saving,
}: {
  state: FieldDraft;
  onUse: (text: string) => void | Promise<void>;
  useLabel?: string;
  saving?: boolean;
}) {
  const { outcome } = state;
  if (state.pending && !outcome) {
    return (
      <div className="mt-2 rounded-[10px] border border-[var(--brand-200)] bg-[var(--surface-brand)] px-3 py-2.5">
        <p className="flex items-center gap-2 text-xs text-[var(--brand-700)]">
          <Spinner size="xs" tone="brand" />
          Reading the task, its card and the client&rsquo;s project…
        </p>
        <div className="motion-progress-track mt-2">
          <div className="motion-progress-bar" />
        </div>
      </div>
    );
  }
  if (!outcome) return null;

  if (outcome.kind === "note") {
    return (
      <div className="mt-2 flex items-start gap-2 rounded-[8px] bg-[var(--surface-1)] px-3 py-2 text-xs text-[var(--text-3)]">
        <DispatchIcon className="mt-px h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
        <span className="min-w-0 flex-1">{outcome.text}</span>
        <button type="button" onClick={state.clear} aria-label="Dismiss" className="shrink-0 text-[var(--text-4)] hover:text-[var(--text-2)]">
          <XMarkIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="mt-2 overflow-hidden rounded-[10px] border border-[var(--brand-300)] bg-[var(--surface-brand)]">
      <p className="flex items-center gap-1.5 border-b border-[var(--brand-200)] px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--brand-700)]" style={{ fontFamily: "var(--font-mono)" }}>
        <DispatchIcon className="h-3.5 w-3.5" />
        Dispatch&rsquo;s draft · check it before you use it
      </p>
      <div className="max-h-[50vh] overflow-y-auto bg-[var(--surface-0)] px-3 py-2.5">
        <Markdown compact>{outcome.text}</Markdown>
      </div>
      {outcome.sources.length ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--brand-200)] px-3 py-2">
          <span className="text-[11px] text-[var(--text-4)]">From</span>
          {outcome.sources.map((s) =>
            s.href ? (
              <a
                key={`${s.kind}:${s.id}`}
                href={s.href}
                target="_blank"
                rel="noreferrer"
                title={s.label}
                className="max-w-[12rem] truncate rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-1.5 py-0.5 text-[11px] text-[var(--text-3)] hover:text-[var(--brand-700)]"
              >
                {s.label}
              </a>
            ) : (
              <span key={`${s.kind}:${s.id}`} title={s.label} className="max-w-[12rem] truncate rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-1.5 py-0.5 text-[11px] text-[var(--text-3)]">
                {s.label}
              </span>
            ),
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--brand-200)] px-3 py-2">
        <Button type="button" variant="primary" size="sm" loading={saving} onClick={() => void Promise.resolve(onUse(outcome.text)).then(state.clear)}>
          {useLabel}
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={state.pending} leadingIcon={state.pending ? <Spinner size="xs" /> : <ArrowPathIcon className="h-3.5 w-3.5" />} onClick={() => void state.run()}>
          Try again
        </Button>
        <Button type="button" variant="tertiary" size="sm" onClick={state.clear}>
          Discard
        </Button>
      </div>
    </div>
  );
}
