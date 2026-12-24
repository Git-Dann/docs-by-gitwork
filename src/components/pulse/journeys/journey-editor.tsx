"use client";

import { useState } from "react";
import { ChevronDownIcon, ChevronUpIcon, PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import type { JourneyInput } from "@/hooks/use-pulse-journeys";
import { cn } from "@/lib/format";
import {
  DEFAULT_STEP_SECONDS, defaultSeconds, FIND_BY, FIND_LABELS, KEYS, KIND_LABELS, MAX_STEPS, MAX_STEP_SECONDS, MIN_SECRET_LENGTH, ROLES, ROLE_LABELS, STEP_KINDS,
  canSubmit, describeStep, journeyProblems, needsTarget, step as makeStep,
  type FindBy, type FindRole, type JourneyFrequency, type JourneyRecord, type JourneyStep, type StepKind, type Viewport,
} from "@/lib/pulse-journeys/steps";

export interface EditorStart {
  journey?: JourneyRecord;
  name?: string;
  steps?: JourneyStep[];
  needsSecrets?: string[];
  baseUrl: string | null;
  secretsAvailable: boolean;
}

/** Build or change a journey in plain words. Nothing here needs code; a CSS selector is the last resort. */
export function JourneyEditor({ start, saving, error, onSave, onClose }: { start: EditorStart; saving: boolean; error: string | null; onSave: (input: JourneyInput, run: boolean) => void; onClose: () => void }) {
  const j = start.journey;
  const [name, setName] = useState(j?.name ?? start.name ?? "");
  const [baseUrl, setBaseUrl] = useState(j?.baseUrl ?? start.baseUrl ?? "");
  const [viewport, setViewport] = useState<Viewport>(j?.viewport ?? "DESKTOP");
  const [frequency, setFrequency] = useState<JourneyFrequency>(j?.frequency ?? "OFF");
  const [onBreak, setOnBreak] = useState(j?.notifyOnBreak ?? true);
  const [onRecovery, setOnRecovery] = useState(j?.notifyOnRecovery ?? true);
  const [steps, setSteps] = useState<JourneyStep[]>(j?.steps ?? start.steps ?? [makeStep("open", { value: "/" })]);
  const saved = j?.secretNames ?? [];
  const [removed, setRemoved] = useState<string[]>([]);
  // Typed here, sent once on save, and never read back.
  const [typed, setTyped] = useState<{ name: string; value: string }[]>(() => {
    const wanted = [...(start.needsSecrets ?? []), ...(j?.steps ?? []).flatMap((s) => (s.secret ? [s.secret] : []))];
    return [...new Set(wanted)].filter((n) => !saved.includes(n)).map((n) => ({ name: n, value: "" }));
  });
  const [tried, setTried] = useState(false);

  const secretNames = [...new Set([...saved.filter((n) => !removed.includes(n)), ...typed.map((t) => t.name.trim()).filter(Boolean)])];
  const problems = journeyProblems(steps, secretNames);
  const shortSecret = typed.some((t) => t.value && t.value.length < MIN_SECRET_LENGTH);
  const blocked = !name.trim() || problems.length > 0 || shortSecret || !baseUrl.trim();

  const set = (i: number, patch: Partial<JourneyStep>) => setSteps((all) => all.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  const move = (i: number, by: -1 | 1) => setSteps((all) => {
    const next = [...all];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return next;
  });

  function save(run: boolean) {
    setTried(true);
    if (blocked) return;
    const secrets: Record<string, string | null> = {};
    for (const n of removed) secrets[n] = null;
    for (const t of typed) if (t.name.trim() && t.value) secrets[t.name.trim()] = t.value;
    onSave({ name: name.trim(), steps, viewport, frequency, notifyOnBreak: onBreak, notifyOnRecovery: onRecovery, ...(baseUrl.trim() !== (j?.baseUrl ?? "") ? { baseUrl: baseUrl.trim() } : {}), ...(Object.keys(secrets).length ? { secrets } : {}) }, run);
  }

  return (
    <Modal open onClose={onClose} title={j ? "Change this journey" : "New journey"} panelClassName="w-full max-w-3xl">
      <div className="max-h-[calc(100dvh-13rem)] space-y-6 overflow-y-auto px-5 py-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs text-[var(--text-3)]">What should work
            <input className="app-input mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Sign in" maxLength={80} />
            {tried && !name.trim() && <span className="mt-1 block text-[var(--danger-500)]">Give the journey a name.</span>}
          </label>
          <label className="block text-xs text-[var(--text-3)]">On this site
            <input className="app-input mt-1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://example.com" inputMode="url" autoCapitalize="none" />
            {tried && !baseUrl.trim() && <span className="mt-1 block text-[var(--danger-500)]">Add the website address.</span>}
          </label>
          <div className="text-xs text-[var(--text-3)]">
            <span className="mb-1 block">Walk it as</span>
            <Segmented label="Walk it as" value={viewport} onChange={setViewport} options={[{ value: "DESKTOP", label: "Computer" }, { value: "PHONE", label: "Phone" }]} />
          </div>
          <label className="block text-xs text-[var(--text-3)]">How often
            <select className="app-select mt-1" value={frequency} onChange={(e) => setFrequency(e.target.value as JourneyFrequency)}>
              <option value="OFF">Only when someone runs it</option><option value="HOURLY">Every hour</option><option value="DAILY">Every day</option>
            </select>
          </label>
        </div>
        {frequency !== "OFF" && (
          <div className="space-y-1.5 text-sm text-[var(--text-2)]">
            <Tick checked={onBreak} onChange={setOnBreak}>Tell us when it stops working. A failure is tried again at once, so a blip says nothing.</Tick>
            <Tick checked={onRecovery} onChange={setOnRecovery}>Tell us when it works again.</Tick>
          </div>
        )}

        <section>
          <h3 className="text-sm font-semibold text-[var(--text-1)]">Steps</h3>
          <p className="mb-3 text-xs leading-5 text-[var(--text-3)]">Use the words you see on the page. Pulse waits for each thing by itself, up to {DEFAULT_STEP_SECONDS} seconds, or 30 for a page to open.</p>
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <StepRow key={s.id} step={s} index={i} count={steps.length} secretNames={secretNames} problem={tried || s.kind === "type" ? problems.find((p) => p.step === i + 1)?.problem ?? null : null}
                onChange={(patch) => set(i, patch)} onMove={(by) => move(i, by)} onDelete={() => setSteps((all) => all.filter((_, n) => n !== i))} />
            ))}
          </ol>
          <Button className="mt-3" size="sm" disabled={steps.length >= MAX_STEPS} onClick={() => setSteps((all) => [...all, makeStep(all.length ? "click" : "open", all.length ? {} : { value: "/" })])}>
            <PlusIcon className="h-4 w-4" /> Add a step
          </Button>
          {tried && problems.find((p) => p.step === null) && <p className="mt-2 text-xs text-[var(--danger-500)]">{problems.find((p) => p.step === null)!.problem}</p>}
        </section>

        <section>
          <h3 className="text-sm font-semibold text-[var(--text-1)]">Saved secrets</h3>
          <p className="mb-3 max-w-[64ch] text-xs leading-5 text-[var(--text-3)]">
            {start.secretsAvailable
              ? "For a test account's email and password. Encrypted when saved, typed only on this site or its sign-in page, never shown again here, and blanked out of screenshots. Use an account made for testing, not a real person's."
              : "Secrets can't be saved on this server yet, because it has no encryption key. Ask whoever runs Foundry to set ENCRYPTION_KEY. Journeys without a password still work."}
          </p>
          <ul className="space-y-2">
            {saved.filter((n) => !removed.includes(n) && !typed.some((t) => t.name === n)).map((n) => (
              <li key={n} className="flex flex-wrap items-center gap-3 text-sm text-[var(--text-2)]">
                <span className="font-medium">{n}</span><span className="text-xs text-[var(--text-4)]">Saved</span>
                <Button variant="link" onClick={() => setTyped((t) => [...t, { name: n, value: "" }])}>Replace</Button>
                <Button variant="link" onClick={() => setRemoved((r) => [...r, n])}>Remove</Button>
              </li>
            ))}
            {start.secretsAvailable && typed.map((t, i) => (
              <li key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <input className="app-input" aria-label="Secret name" placeholder="Name, like Password" maxLength={40} value={t.name} readOnly={saved.includes(t.name)} onChange={(e) => setTyped((all) => all.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))} />
                <div>
                  <input className="app-input" aria-label={`Value of ${t.name || "the secret"}`} type="password" autoComplete="new-password" placeholder="Value" value={t.value} onChange={(e) => setTyped((all) => all.map((x, n) => (n === i ? { ...x, value: e.target.value } : x)))} />
                  {t.value && t.value.length < MIN_SECRET_LENGTH && <p className="mt-1 text-xs text-[var(--danger-500)]">At least {MIN_SECRET_LENGTH} characters.</p>}
                </div>
                <Button variant="utility" size="icon-sm" aria-label="Take this secret off" onClick={() => setTyped((all) => all.filter((_, n) => n !== i))}><TrashIcon className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
          {start.secretsAvailable && <Button className="mt-2" size="sm" onClick={() => setTyped((t) => [...t, { name: "", value: "" }])}><PlusIcon className="h-4 w-4" /> Add a secret</Button>}
        </section>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
        {(error || (tried && blocked)) && <p role="alert" className="mr-auto min-w-0 text-xs leading-5 text-[var(--danger-500)]">{error ?? "Some of this needs another look."}</p>}
        <Button size="md" onClick={onClose}>Cancel</Button>
        <Button size="md" disabled={saving} onClick={() => save(false)}>Save</Button>
        <Button size="md" variant="primary" disabled={saving} onClick={() => save(true)}>{saving ? "Saving…" : "Save and run"}</Button>
      </div>
    </Modal>
  );
}

function Tick({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-start gap-2 leading-5">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-600)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

const VALUE: Partial<Record<StepKind, { label: string; placeholder: string }>> = {
  open: { label: "Page", placeholder: "/contact" },
  type: { label: "Type this", placeholder: "test@example.com" },
  choose: { label: "Option", placeholder: "United Kingdom" },
  expectText: { label: "Words", placeholder: "Thank you" },
  expectNoText: { label: "Words", placeholder: "Something went wrong" },
  expectAddress: { label: "Address contains", placeholder: "/checkout" },
  expectTitle: { label: "Title contains", placeholder: "Your account" },
};
const TARGET_LABEL: Partial<Record<StepKind, string>> = { click: "Button or link", type: "Box", secret: "Box", choose: "Drop-down", tick: "Box", waitFor: "What appears", expectVisible: "Button, box or link" };

function StepRow({ step: s, index, count, secretNames, problem, onChange, onMove, onDelete }: {
  step: JourneyStep; index: number; count: number; secretNames: string[]; problem: string | null;
  onChange: (patch: Partial<JourneyStep>) => void; onMove: (by: -1 | 1) => void; onDelete: () => void;
}) {
  const [more, setMore] = useState(Boolean((s.by && s.by !== "auto") || s.seconds));
  const value = VALUE[s.kind];
  return (
    <li className="rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3">
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <span className="mr-auto w-5 shrink-0 text-center sm:mr-0 text-xs tabular-nums text-[var(--text-4)]">{index + 1}</span>
        <select aria-label={`Step ${index + 1}`} className="app-select order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0" value={s.kind}
          onChange={(e) => onChange({ kind: e.target.value as StepKind, submits: undefined, ...(e.target.value === "press" ? { value: "Enter" } : s.kind === "press" ? { value: "" } : {}) })}>
          {STEP_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
        <Button variant="utility" size="icon-sm" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => onMove(-1)}><ChevronUpIcon className="h-4 w-4" /></Button>
        <Button variant="utility" size="icon-sm" aria-label={`Move step ${index + 1} down`} disabled={index === count - 1} onClick={() => onMove(1)}><ChevronDownIcon className="h-4 w-4" /></Button>
        <Button variant="utility" size="icon-sm" aria-label={`Delete step ${index + 1}`} onClick={onDelete}><TrashIcon className="h-4 w-4" /></Button>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 sm:pl-7">
        {needsTarget(s.kind) && (
          <label className="block text-xs text-[var(--text-3)]">{TARGET_LABEL[s.kind]}
            <input className="app-input mt-1" value={s.target ?? ""} onChange={(e) => onChange({ target: e.target.value })} placeholder={s.by === "css" ? "#add-to-basket" : s.kind === "click" ? "Add to basket" : "Email"} maxLength={200} />
          </label>
        )}
        {value && (
          <label className="block text-xs text-[var(--text-3)]">{value.label}
            <input className="app-input mt-1" value={s.value ?? ""} onChange={(e) => onChange({ value: e.target.value })} placeholder={value.placeholder} maxLength={500} />
          </label>
        )}
        {s.kind === "secret" && (
          <label className="block text-xs text-[var(--text-3)]">Saved secret
            <select className="app-select mt-1" value={s.secret ?? ""} onChange={(e) => onChange({ secret: e.target.value })}>
              <option value="">Pick one</option>
              {[...new Set([...secretNames, ...(s.secret ? [s.secret] : [])])].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        {s.kind === "press" && (
          <label className="block text-xs text-[var(--text-3)]">Key
            <select className="app-select mt-1" value={s.value || "Enter"} onChange={(e) => onChange({ value: e.target.value })}>{KEYS.map((k) => <option key={k} value={k}>{k.replace("Arrow", "Arrow ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</option>)}</select>
          </label>
        )}
        {s.kind === "tick" && <div className="self-end pb-2 text-sm text-[var(--text-2)]"><Tick checked={s.untick === true} onChange={(v) => onChange({ untick: v || undefined })}>Take the tick off instead</Tick></div>}
        {s.kind === "cookies" && <p className="text-xs leading-5 text-[var(--text-3)] sm:col-span-2">Says no to cookies where the banner offers it. If there is no banner, this step passes.</p>}
      </div>
      {canSubmit(s.kind) && (
        <div className={cn("mt-2 text-sm sm:ml-7", s.submits ? "rounded-[6px] border border-[var(--warning-500)] px-2.5 py-2 text-[var(--text-1)]" : "text-[var(--text-3)]")}>
          <Tick checked={s.submits === true} onChange={(v) => onChange({ submits: v || undefined })}>
            This submits something{s.submits ? ". It will really be sent, every time this runs: a sign-in, a message, an order." : ", like signing in or sending a message"}
          </Tick>
        </div>
      )}
      {more ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2 sm:pl-7">
          {needsTarget(s.kind) && (
            <label className="block text-xs text-[var(--text-3)]">Find it by
              <select className="app-select mt-1" value={s.by ?? "auto"} onChange={(e) => onChange({ by: e.target.value as FindBy, role: e.target.value === "role" ? s.role ?? "button" : undefined })}>{FIND_BY.map((b) => <option key={b} value={b}>{FIND_LABELS[b]}</option>)}</select>
            </label>
          )}
          {needsTarget(s.kind) && s.by === "role" && (
            <label className="block text-xs text-[var(--text-3)]">Kind of thing
              <select className="app-select mt-1" value={s.role ?? "button"} onChange={(e) => onChange({ role: e.target.value as FindRole })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>
            </label>
          )}
          <label className="block text-xs text-[var(--text-3)]">Wait up to (seconds)
            <input className="app-input mt-1" type="number" min={1} max={MAX_STEP_SECONDS} value={s.seconds ?? ""} placeholder={String(defaultSeconds(s.kind))} onChange={(e) => onChange({ seconds: e.target.value ? Math.min(MAX_STEP_SECONDS, Math.max(1, Math.round(Number(e.target.value)))) : undefined })} />
          </label>
        </div>
      ) : (
        <button type="button" onClick={() => setMore(true)} className="mt-2 text-xs text-[var(--text-4)] hover:text-[var(--text-2)] sm:ml-7">{needsTarget(s.kind) ? "Find it another way, or wait longer" : "Wait longer"}</button>
      )}
      {problem && <p className="mt-2 text-xs leading-5 text-[var(--danger-500)] sm:pl-7">{problem}</p>}
      <span className="sr-only">{describeStep(s)}</span>
    </li>
  );
}
