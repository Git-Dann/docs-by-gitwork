"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { starterTemplates, type JourneyDraft } from "@/lib/pulse-journeys/templates";
import { describeStep } from "@/lib/pulse-journeys/steps";

type Look = (baseUrl?: string) => Promise<{ suggestions: JourneyDraft[]; problem: string | null }>;

/** Looks at the site and offers journeys from what is really on it, or the starter templates to edit. */
export function JourneySuggest({ baseUrl, look, taken, adding, onAdd, onEdit, onClose, mode }: {
  baseUrl: string | null; look: Look; taken: string[]; adding: boolean; mode: "suggest" | "templates";
  onAdd: (drafts: JourneyDraft[], baseUrl: string) => void; onEdit: (draft: JourneyDraft | null, baseUrl: string) => void; onClose: () => void;
}) {
  const [site, setSite] = useState(baseUrl ?? "");
  const [state, setState] = useState<{ at: "ask" | "looking" | "done"; drafts: JourneyDraft[]; problem: string | null }>({ at: mode === "suggest" && baseUrl ? "looking" : mode === "templates" ? "done" : "ask", drafts: mode === "templates" ? starterTemplates() : [], problem: null });
  const [off, setOff] = useState<string[]>([]);
  const begun = useRef(false);

  async function go(url?: string) {
    setState({ at: "looking", drafts: [], problem: null });
    try {
      const r = await look(url);
      setState({ at: "done", drafts: r.suggestions, problem: r.problem });
    } catch (e) {
      setState({ at: "done", drafts: [], problem: (e as Error).message });
    }
  }
  useEffect(() => {
    if (mode !== "suggest" || !baseUrl || begun.current) return;
    begun.current = true;
    void go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = state.drafts.filter((d) => d.needsSecrets.length === 0);
  const picked = mode === "suggest" ? ready.filter((d) => !off.includes(d.key) && !taken.includes(d.name)) : [];

  return (
    <Modal open onClose={onClose} title={mode === "suggest" ? "Suggested journeys" : "Start a journey"} panelClassName="w-full max-w-2xl">
      <div className="max-h-[calc(100dvh-13rem)] space-y-4 overflow-y-auto px-5 py-5">
        {state.at === "ask" && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (site.trim()) void go(site.trim()); }}>
            <label className="min-w-[220px] flex-1 text-xs text-[var(--text-3)]">The live website for this project
              <input className="app-input mt-1" value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://example.com" inputMode="url" autoCapitalize="none" />
            </label>
            <Button size="md" type="submit" variant="primary">Look at it</Button>
          </form>
        )}
        {state.at === "looking" && (
          <div role="status" className="py-6 text-center">
            <p className="text-sm font-medium text-[var(--text-1)]">Looking round the site…</p>
            <p className="mx-auto mt-1 max-w-[48ch] text-xs leading-5 text-[var(--text-3)]">Pulse opens the home page, then the sign-in, sign-up, contact and product pages it links to, and tries one search. It fills nothing in. About 20 seconds.</p>
          </div>
        )}
        {state.at === "done" && mode === "suggest" && (
          <p className="text-sm leading-6 text-[var(--text-2)]">
            {state.problem ?? (state.drafts.length ? "Made from the real links, boxes and buttons on the site. None of these sends anything unless it says so." : "Pulse opened the site but found no form, search or product it could be sure of. Start from a template instead.")}
          </p>
        )}
        {state.at === "done" && mode === "templates" && <p className="text-sm leading-6 text-[var(--text-2)]">Pick the nearest one, then change the words to what your pages say.</p>}
        <ul className="space-y-3">
          {state.drafts.map((d) => {
            const have = mode === "suggest" && taken.includes(d.name);
            const canPick = mode === "suggest" && d.needsSecrets.length === 0 && !have;
            return (
              <li key={d.key} className="rounded-[8px] border border-[var(--border-2)] p-3">
                <div className="flex items-start gap-3">
                  {canPick && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[var(--brand-600)]" aria-label={`Add ${d.name}`} checked={!off.includes(d.key)} onChange={(e) => setOff((o) => (e.target.checked ? o.filter((k) => k !== d.key) : [...o, d.key]))} />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--text-1)]">{d.name}{have && <span className="ml-2 text-xs font-normal text-[var(--text-4)]">Already added</span>}</p>
                    <p className="text-xs leading-5 text-[var(--text-3)]">{d.about}</p>
                    {d.found && <p className="text-xs leading-5 text-[var(--text-4)] [overflow-wrap:anywhere]">Found: {d.found}</p>}
                    <details className="mt-1 text-xs text-[var(--text-3)]">
                      <summary className="cursor-pointer text-[var(--text-4)] hover:text-[var(--text-2)]">{d.steps.length} steps</summary>
                      <ol className="mt-1 list-decimal space-y-0.5 pl-5 leading-5 [overflow-wrap:anywhere]">{d.steps.map((s) => <li key={s.id}>{describeStep(s)}{s.submits && <span className="text-[var(--warning-text)]"> (sends the form)</span>}</li>)}</ol>
                    </details>
                  </div>
                  <Button size="sm" onClick={() => onEdit(d, site)}>{mode === "templates" ? "Use" : d.needsSecrets.length ? "Set up" : "Edit first"}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
        <Button className="mr-auto" size="md" onClick={() => onEdit(null, site)}>Start from nothing</Button>
        {mode === "suggest" && state.at === "done" && state.drafts.length === 0 && <Button size="md" onClick={() => setState({ at: "done", drafts: starterTemplates().map((t) => ({ ...t, needsSecrets: t.needsSecrets.length ? t.needsSecrets : [] })), problem: null })}>Show templates</Button>}
        {mode === "suggest" && ready.length > 0 && (
          <Button size="md" variant="primary" disabled={adding || picked.length === 0} onClick={() => onAdd(picked, site)}>{adding ? "Adding…" : `Add ${picked.length} and run ${picked.length === 1 ? "it" : "them"}`}</Button>
        )}
      </div>
    </Modal>
  );
}
