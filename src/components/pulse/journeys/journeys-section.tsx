"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useJourneyActions, usePulseJourneys, type JourneyInput } from "@/hooks/use-pulse-journeys";
import type { JourneyDraft } from "@/lib/pulse-journeys/templates";
import { successRate, type JourneyRecord } from "@/lib/pulse-journeys/steps";
import { JourneyBadge, RunStrip, when } from "./journey-bits";
import { JourneyEditor, type EditorStart } from "./journey-editor";
import { JourneyRun } from "./journey-run";
import { JourneySuggest } from "./journey-suggest";

const OFTEN = { OFF: "run by hand", HOURLY: "every hour", DAILY: "every day" } as const;

/**
 * Journeys on a project's page: the things a person must be able to do, walked in a real browser.
 * The one part of Pulse that uses the product rather than reading it.
 */
export function JourneysSection({ slug, num, canManage }: { slug: string; num: string; canManage: boolean }) {
  const { data, isLoading, error } = usePulseJourneys(slug);
  const actions = useJourneyActions(slug);
  const [open, setOpen] = useState<{ journey: string; run: string | null } | null>(null);
  const [editing, setEditing] = useState<EditorStart | null>(null);
  const [picking, setPicking] = useState<"suggest" | "templates" | null>(null);
  const [deleting, setDeleting] = useState<JourneyRecord | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const journeys = data?.journeys ?? [];

  // An alert links to its own journey.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("journey");
    if (id) setOpen({ journey: id, run: null });
  }, []);

  async function run(id: string) {
    setProblem(null);
    try {
      const { runId } = await actions.run.mutateAsync(id);
      setOpen({ journey: id, run: runId });
    } catch (e) {
      setProblem((e as Error).message);
    }
  }

  async function save(input: JourneyInput, thenRun: boolean) {
    setProblem(null);
    try {
      const { journey } = editing?.journey ? await actions.update.mutateAsync({ id: editing.journey.id, ...input }) : await actions.create.mutateAsync(input);
      setEditing(null);
      if (thenRun) await run(journey.id);
    } catch (e) {
      setProblem((e as Error).message);
    }
  }

  async function addAll(drafts: JourneyDraft[], baseUrl: string) {
    setAdding(true);
    setProblem(null);
    try {
      let first: { journey: string; run: string } | null = null;
      for (const d of drafts) {
        const { journey } = await actions.create.mutateAsync({ name: d.name, steps: d.steps, ...(baseUrl ? { baseUrl } : {}) });
        // Each waits its turn for the browser, so they can all be started now.
        const { runId } = await actions.run.mutateAsync(journey.id);
        first ??= { journey: journey.id, run: runId };
      }
      setOpen(first);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setPicking(null);
      setAdding(false);
      actions.refresh();
    }
  }

  const blank = { baseUrl: data?.baseUrl ?? null, secretsAvailable: data?.secretsAvailable ?? false };
  return (
    <div className="widget-card" id="journeys">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // JOURNEYS`}</span>
        {journeys.length > 0 && <span className="widget-header-right">{journeys.filter((j) => j.lastStatus === "PASSED").length} of {journeys.length} working</span>}
      </div>
      <div className="widget-body space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-[64ch] text-sm leading-6 text-[var(--text-2)]">
            What a person must be able to do here, walked through in a real browser. When one breaks, Pulse says which step, and shows the screen.
          </p>
          {canManage && data && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setPicking("templates")}>Add a journey</Button>
              <Button variant="primary" onClick={() => setPicking("suggest")}>Suggest journeys</Button>
            </div>
          )}
        </div>
        {problem && !editing && <p role="alert" className="text-sm text-[var(--danger-500)]">{problem}</p>}
        {isLoading && <p className="text-sm text-[var(--text-3)]">Loading journeys…</p>}
        {error && <p className="text-sm text-[var(--danger-500)]">Journeys could not be loaded.</p>}
        {data && journeys.length === 0 && (
          <p className="text-sm leading-6 text-[var(--text-3)]">None yet. {canManage ? "Suggest journeys looks at the site and proposes some that are ready to run." : "Someone who can manage Pulse can add them."}</p>
        )}
        {journeys.length > 0 && (
          <ul className="divide-y divide-[var(--border-2)]">
            {journeys.map((j) => {
              const rate = successRate(j.runs);
              const isOpen = open?.journey === j.id;
              const running = j.runs[0]?.status === "RUNNING";
              const shown = isOpen ? open.run ?? j.runs[0]?.id ?? null : null;
              return (
                <li key={j.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-[240px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 truncate text-sm font-medium text-[var(--text-1)]" title={j.name}>{j.name}</p>
                        <JourneyBadge status={running ? "RUNNING" : j.lastStatus} />
                      </div>
                      <p className="mt-0.5 text-xs leading-5 text-[var(--text-4)]">
                        {j.steps.length} {j.steps.length === 1 ? "step" : "steps"}, {j.viewport === "PHONE" ? "phone" : "computer"}, {j.isActive ? OFTEN[j.frequency] : "paused"}. Last run {when(j.lastRunAt)}.
                      </p>
                      {!running && j.lastStatus === "FAILED" && j.runs[0]?.message && !isOpen && <p className="mt-0.5 text-xs leading-5 text-[var(--danger-500)] [overflow-wrap:anywhere]">{j.runs[0].message}</p>}
                    </div>
                    {j.runs.length > 0 && (
                      <div className="shrink-0">
                        <RunStrip runs={j.runs} selected={shown} onSelect={(run) => setOpen({ journey: j.id, run })} />
                        <p className="mt-1 text-[11px] text-[var(--text-4)]">{rate.percent === null ? "No answer yet" : `${rate.percent}% of ${rate.counted} ${rate.counted === 1 ? "run" : "runs"} passed`}</p>
                      </div>
                    )}
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {canManage && <Button disabled={running || actions.run.isPending} onClick={() => void run(j.id)}>{running ? "Running…" : "Run now"}</Button>}
                      {canManage && <Button onClick={() => { setProblem(null); setEditing({ journey: j, ...blank }); }}>Edit</Button>}
                      {j.runs.length > 0 && <Button aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : { journey: j.id, run: null })}>{isOpen ? "Hide" : "Details"}</Button>}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="mt-4 rounded-[8px] border border-[var(--border-2)] p-4">
                      {shown ? <JourneyRun key={shown} journeyId={j.id} runId={shown} /> : <p className="text-sm text-[var(--text-3)]">This journey has not run yet.</p>}
                      {canManage && (
                        <div className="mt-4 flex flex-wrap gap-4 border-t border-[var(--border-2)] pt-3 text-xs">
                          {j.frequency !== "OFF" && <Button variant="link" onClick={() => actions.update.mutate({ id: j.id, isActive: !j.isActive })}>{j.isActive ? "Pause the schedule" : "Start the schedule again"}</Button>}
                          <Button variant="link" onClick={() => setDeleting(j)}>Delete this journey</Button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {picking && (
        <JourneySuggest mode={picking} baseUrl={blank.baseUrl} look={(url) => actions.suggest.mutateAsync(url)} taken={journeys.map((j) => j.name)} adding={adding} onClose={() => setPicking(null)}
          onAdd={(d, url) => void addAll(d, url)}
          onEdit={(d, url) => { setPicking(null); setProblem(null); setEditing({ ...blank, baseUrl: url || blank.baseUrl, name: d?.name, steps: d?.steps, needsSecrets: d?.needsSecrets }); }} />
      )}
      {editing && <JourneyEditor start={editing} saving={actions.create.isPending || actions.update.isPending} error={problem} onSave={(input, r) => void save(input, r)} onClose={() => { setEditing(null); setProblem(null); }} />}
      <Modal open={deleting !== null} onClose={() => setDeleting(null)} title="Delete this journey" panelClassName="w-full max-w-md">
        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-6 text-[var(--text-2)]">&ldquo;{deleting?.name}&rdquo;, its runs, screenshots and saved secrets will be deleted for good.</p>
          <div className="flex justify-end gap-2">
            <Button size="md" onClick={() => setDeleting(null)}>Keep it</Button>
            <Button size="md" variant="danger" disabled={actions.remove.isPending} onClick={() => { if (deleting) actions.remove.mutate(deleting.id, { onSuccess: () => setDeleting(null), onError: (e) => { setProblem((e as Error).message); setDeleting(null); } }); }}>Delete</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
