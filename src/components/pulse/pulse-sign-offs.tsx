"use client";

/**
 * The part of a handover no scan can answer: has a backup been restored, who holds the domain
 * login. A few questions for a person, each kept with who said it and when, and asked again once
 * the answer is old. It never touches the score.
 */

import { useState } from "react";
import { CheckCircleIcon, ClockIcon, MinusCircleIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAddPulseSignOff, usePulseSignOffs } from "@/hooks/use-pulse";
import { SIGN_OFF_QUESTIONS, latestSignOffs, signOffState, type SignOffAnswer, type SignOffQuestion, type SignOffState } from "@/lib/pulse-signoff";

const WORDS: Record<SignOffState, string> = { none: "Nobody has said", yes: "Yes", not_yet: "Not yet", not_needed: "Doesn't apply", old: "Check again" };

export function PulseSignOffs({ num, scanId, canManage }: { num: string; scanId: string; canManage: boolean }) {
  const { data, isPending, isError } = usePulseSignOffs(scanId);
  const add = useAddPulseSignOff(scanId);
  const [open, setOpen] = useState<SignOffQuestion | null>(null);
  const [note, setNote] = useState("");
  const said = latestSignOffs(data?.signOffs ?? []);
  const states = SIGN_OFF_QUESTIONS.map((q) => signOffState(q, said.get(q.id)));
  const settled = states.filter((s) => s === "yes" || s === "not_needed").length;

  async function answer(value: SignOffAnswer) {
    try {
      await add.mutateAsync({ question: open!.id, answer: value, note: note.trim() || null });
      setOpen(null);
    } catch { /* shown in the dialog */ }
  }

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{num} {"// ONLY A PERSON CAN CONFIRM"}</span>
        {data && <span className="widget-header-right">{settled} of {SIGN_OFF_QUESTIONS.length}<span className="hidden sm:inline"> settled</span></span>}
      </div>
      <div className="widget-body">
        {isPending ? <div className="h-32 animate-pulse rounded-[6px] bg-[var(--surface-2)]" />
          : isError ? <p className="text-sm text-[var(--text-3)]">These could not be loaded. Refresh the page to try again.</p> : (
          <ul className="divide-y divide-[var(--border-2)]">
            {SIGN_OFF_QUESTIONS.map((q, i) => {
              const state = states[i];
              const a = said.get(q.id);
              return (
                <li key={q.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <Mark state={state} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium leading-5 text-[var(--text-1)]">{q.question}</p>
                    <p className="mt-1 break-words text-xs leading-5 text-[var(--text-3)]">
                      {state === "none" ? q.why : `${WORDS[state]}. ${a!.byName ?? "Someone"}, ${new Date(a!.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.${a!.note ? ` ${a!.note}` : ""}`}
                    </p>
                  </div>
                  {canManage && <Button size="xs" variant="secondary" aria-label={`${state === "none" ? "Answer" : "Update"}: ${q.question}`} onClick={() => { add.reset(); setNote(a?.note ?? ""); setOpen(q); }}>{state === "none" ? "Answer" : "Update"}</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title="Confirm">
        {open && (
          <div className="widget-body space-y-3">
            <p className="text-base font-medium leading-6 text-[var(--text-1)]">{open.question}</p>
            <p className="text-sm leading-6 text-[var(--text-2)]">{open.why}</p>
            <label className="block text-sm text-[var(--text-2)]">
              {open.hint}
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} className="app-input mt-1 w-full px-3 py-2 text-base sm:text-sm" />
            </label>
            {add.isError && <p role="alert" className="text-xs text-[var(--danger-500)]">{add.error instanceof Error ? add.error.message : "That was not saved. Try again."}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" disabled={add.isPending} onClick={() => void answer("NOT_NEEDED")}>Doesn&apos;t apply</Button>
              <Button variant="secondary" disabled={add.isPending} onClick={() => void answer("NOT_YET")}>Not yet</Button>
              <Button variant="primary" disabled={add.isPending} onClick={() => void answer("YES")}>Yes</Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}

function Mark({ state }: { state: SignOffState }) {
  const cls = "mt-0.5 h-4 w-4 shrink-0";
  if (state === "yes") return <CheckCircleIcon aria-hidden className={`${cls} text-[var(--success-text)]`} />;
  if (state === "old" || state === "not_yet") return <ClockIcon aria-hidden className={`${cls} text-[var(--warning-text)]`} />;
  if (state === "not_needed") return <MinusCircleIcon aria-hidden className={`${cls} text-[var(--text-4)]`} />;
  return <span aria-hidden className={`${cls} rounded-full border-2 border-dashed border-[var(--border-1)]`} />;
}
