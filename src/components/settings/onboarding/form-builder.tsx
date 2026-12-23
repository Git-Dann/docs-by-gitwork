"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowLeftIcon,
  Bars2Icon,
  CheckCircleIcon,
  PlusIcon,
  TrashIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExclamationTriangleIcon,
  SparklesIcon,
  ClipboardDocumentCheckIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/motion/spinner";
import { SettingsCard } from "@/components/settings/settings-card";
import { cn } from "@/lib/format";
import { fieldIdSet, isFieldVisible } from "@/lib/onboarding/structure";
import { fieldTypeMeta } from "@/lib/onboarding/field-types";
import { RECOMMENDED_REQUIRED_KEYS } from "@/lib/onboarding/system-fields";
import { useOnboardingForm, useUpdateOnboardingForm } from "@/hooks/use-onboarding-forms";
import { FieldRenderer, type BankInput, type BankSummary } from "@/components/onboarding/field-renderer";
import { AddFieldPalette } from "@/components/settings/onboarding/add-field-palette";
import { OptionsEditor } from "@/components/settings/onboarding/options-editor";
import { defaultBadgeClass } from "@/components/settings/onboarding/template-list";
import type {
  OnboardingAnswers,
  OnboardingAnswerValue,
  OnboardingFieldDef,
  OnboardingFormStructure,
  OnboardingStepDef,
} from "@/types/onboarding";

const WIDTH_TYPES = new Set(["short_text", "email", "phone", "url", "number", "select"]);
const REQUIRABLE = new Set(["short_text", "long_text", "email", "phone", "url", "number", "select", "multiselect", "checkbox"]);
const RECOMMENDED = new Set(RECOMMENDED_REQUIRED_KEYS);
/** Autosave waits this long after the last edit. */
const SAVE_DELAY_MS = 700;

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function errorText(err: unknown): string | undefined {
  return err instanceof Error && err.message ? err.message : undefined;
}

type Selection = { kind: "welcome" } | { kind: "review" } | { kind: "step"; id: string };

export function OnboardingFormBuilder({
  formId,
  focusName = false,
  onBack,
}: {
  formId: string;
  /** A brand-new form: put the caret in its name so "Untitled form" gets replaced. */
  focusName?: boolean;
  onBack: () => void;
}) {
  const { data, isPending } = useOnboardingForm(formId);
  const update = useUpdateOnboardingForm();
  const toast = useToast();

  const [structure, setStructure] = useState<OnboardingFormStructure | null>(null);
  const [name, setName] = useState("");
  const [sel, setSel] = useState<Selection>({ kind: "welcome" });
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<OnboardingAnswers>({});
  // A save is waiting on the debounce timer (so the status says "Saving…" straight away).
  const [queued, setQueued] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [edited, setEdited] = useState(false);
  const loadedRef = useRef<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  /** The structure the debounce timer will save. Flushed on unmount so the last edit lands. */
  const pendingRef = useRef<OnboardingFormStructure | null>(null);
  /** Always the latest structure, for undo handlers that run after a later render. */
  const structureRef = useRef<OnboardingFormStructure | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const mutateRef = useRef(update.mutate);
  mutateRef.current = update.mutate;

  // Initialise local state once when the form loads (don't clobber edits on refetch).
  useEffect(() => {
    if (data?.form && loadedRef.current !== data.form.id) {
      loadedRef.current = data.form.id;
      structureRef.current = data.form.structure;
      setStructure(data.form.structure);
      setName(data.form.name);
      if (data.form.structure.steps[0]) setSel({ kind: "step", id: data.form.structure.steps[0].id });
    }
  }, [data]);

  useEffect(() => {
    if (focusName && structure && nameRef.current && document.activeElement !== nameRef.current) {
      nameRef.current.focus();
      nameRef.current.select();
    }
    // Only when the form first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusName, structure === null]);

  // Leaving the builder (All forms, or another Settings page) must not lose the last edit:
  // send whatever the debounce timer was still holding, rather than cancelling it.
  useEffect(
    () => () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending) mutateRef.current({ id: formId, structure: pending });
    },
    [formId],
  );

  const save = useCallback(
    (next: OnboardingFormStructure) => {
      update.mutate(
        { id: formId, structure: next },
        {
          onSuccess: () => setSaveFailed(false),
          onError: (err) => {
            setSaveFailed(true);
            toast.error("Couldn't save the form", errorText(err));
          },
        },
      );
    },
    [formId, update, toast],
  );

  const commitStructure = useCallback(
    (next: OnboardingFormStructure) => {
      structureRef.current = next;
      pendingRef.current = next;
      setStructure(next);
      setEdited(true);
      setQueued(true);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        pendingRef.current = null;
        setQueued(false);
        save(next);
      }, SAVE_DELAY_MS);
    },
    [save],
  );

  const saveName = () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === data?.form.name) return;
    setEdited(true);
    update.mutate(
      { id: formId, name: trimmed },
      {
        onSuccess: () => setSaveFailed(false),
        onError: (err) => {
          setSaveFailed(true);
          toast.error("Couldn't rename the form", errorText(err));
        },
      },
    );
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (isPending || !structure) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[var(--text-4)]">
        Loading form…
      </div>
    );
  }

  const steps = structure.steps;
  const selStep = sel.kind === "step" ? steps.find((s) => s.id === sel.id) ?? null : null;
  const editorTitle =
    sel.kind === "welcome"
      ? "Welcome screen"
      : sel.kind === "review"
        ? "Review & submit"
        : selStep?.title || "Step";
  const usedSystemKeys = new Set(
    steps.flatMap((s) => s.fields.map((f) => f.systemKey).filter((k): k is string => Boolean(k))),
  );

  // ── Structure mutators ──────────────────────────────────────────────
  const setSteps = (next: OnboardingStepDef[]) => commitStructure({ ...structure, steps: next });

  const addStep = () => {
    const id = newId("step");
    const step: OnboardingStepDef = { id, key: id, title: "New step", fields: [] };
    commitStructure({ ...structure, steps: [...steps, step] });
    setSel({ kind: "step", id });
  };
  const updateStep = (id: string, patch: Partial<OnboardingStepDef>) =>
    setSteps(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  const deleteStep = (id: string) => {
    const index = steps.findIndex((s) => s.id === id);
    const removed = steps[index];
    if (!removed) return;
    setSteps(steps.filter((s) => s.id !== id));
    if (sel.kind === "step" && sel.id === id) setSel({ kind: "welcome" });
    toast.undo(`Deleted “${removed.title || "Untitled"}”`, () => {
      const current = structureRef.current;
      if (!current || current.steps.some((s) => s.id === removed.id)) return;
      const next = [...current.steps];
      next.splice(Math.min(index, next.length), 0, removed);
      commitStructure({ ...current, steps: next });
      setSel({ kind: "step", id: removed.id });
    });
  };

  const addField = (stepId: string, field: OnboardingFieldDef) =>
    setSteps(steps.map((s) => (s.id === stepId ? { ...s, fields: [...s.fields, field] } : s)));
  const updateField = (stepId: string, fieldId: string, patch: Partial<OnboardingFieldDef>) =>
    setSteps(
      steps.map((s) =>
        s.id === stepId
          ? { ...s, fields: s.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)) }
          : s,
      ),
    );
  const deleteField = (stepId: string, fieldId: string) => {
    const step = steps.find((s) => s.id === stepId);
    const index = step?.fields.findIndex((f) => f.id === fieldId) ?? -1;
    const removed = step?.fields[index];
    if (!removed) return;
    setSteps(steps.map((s) => (s.id === stepId ? { ...s, fields: s.fields.filter((f) => f.id !== fieldId) } : s)));
    toast.undo(`Deleted “${removed.label || fieldTypeMeta(removed.type).displayName}”`, () => {
      const current = structureRef.current;
      if (!current) return;
      commitStructure({
        ...current,
        steps: current.steps.map((s) => {
          if (s.id !== stepId || s.fields.some((f) => f.id === removed.id)) return s;
          const fields = [...s.fields];
          fields.splice(Math.min(index, fields.length), 0, removed);
          return { ...s, fields };
        }),
      });
    });
  };

  const onStepsDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = steps.findIndex((s) => s.id === active.id);
    const to = steps.findIndex((s) => s.id === over.id);
    if (from < 0 || to < 0) return;
    setSteps(arrayMove(steps, from, to));
  };
  const onFieldsDragEnd = (stepId: string) => (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const step = steps.find((s) => s.id === stepId);
    if (!step) return;
    const from = step.fields.findIndex((f) => f.id === active.id);
    const to = step.fields.findIndex((f) => f.id === over.id);
    if (from < 0 || to < 0) return;
    updateStep(stepId, { fields: arrayMove(step.fields, from, to) });
  };

  const setPreviewAnswer = (id: string, value: OnboardingAnswerValue) =>
    setPreviewAnswers((prev) => ({ ...prev, [id]: value }));

  const saving = queued || update.isPending;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            leadingIcon={<ArrowLeftIcon className="h-4 w-4" />}
            onClick={onBack}
          >
            All forms
          </Button>
          <input
            ref={nameRef}
            aria-label="Form name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="app-input max-w-xs text-base font-semibold sm:text-sm"
            placeholder="Form name"
          />
          {data?.form.isDefault ? <span className={defaultBadgeClass}>Default</span> : null}
        </div>
        <SaveStatus
          saving={saving}
          failed={saveFailed}
          edited={edited}
          onRetry={() => structureRef.current && save(structureRef.current)}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <SettingsCard title="Structure" bodyClassName="space-y-1">
            <OutlineItem
              icon={SparklesIcon}
              label="Welcome screen"
              active={sel.kind === "welcome"}
              onClick={() => setSel({ kind: "welcome" })}
            />
            <p className="px-1 pt-3 text-xs font-medium text-[var(--text-4)]">Steps</p>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onStepsDragEnd}>
              <SortableContext items={steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-1">
                  {steps.map((step, i) => (
                    <SortableStepRow
                      key={step.id}
                      step={step}
                      index={i + 1}
                      active={sel.kind === "step" && sel.id === step.id}
                      onSelect={() => setSel({ kind: "step", id: step.id })}
                      onDelete={() => deleteStep(step.id)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
            <button
              type="button"
              onClick={addStep}
              className="mt-1 flex w-full items-center gap-2 rounded-[6px] border border-dashed border-[var(--border-2)] px-3 py-2 text-xs font-medium text-[var(--text-3)] transition hover:border-[var(--brand-300)] hover:text-[var(--brand-700)]"
            >
              <PlusIcon className="h-4 w-4" />
              Add step
            </button>
            <div className="pt-2">
              <OutlineItem
                icon={ClipboardDocumentCheckIcon}
                label="Review & submit screen"
                active={sel.kind === "review"}
                onClick={() => setSel({ kind: "review" })}
              />
            </div>
          </SettingsCard>
        </div>

        <div className="lg:col-span-8">
          <SettingsCard
            title={editorTitle}
            right={
              <Segmented
                label="Show"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "edit", label: "Edit" },
                  { value: "preview", label: "Preview" },
                ]}
              />
            }
            bodyClassName="space-y-4"
          >
            {mode === "preview" ? (
              // What the client sees on this screen, using the copy being edited.
              <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-canvas)] p-4 sm:p-6">
                <div className="mx-auto max-w-md">
                  <StepPreview
                    structure={structure}
                    selStep={selStep}
                    sel={sel}
                    answers={previewAnswers}
                    setAnswer={setPreviewAnswer}
                  />
                </div>
              </div>
            ) : (
              <>
                {sel.kind === "welcome" && (
                  <WelcomeEditor structure={structure} onChange={(welcome) => commitStructure({ ...structure, welcome })} />
                )}
                {sel.kind === "review" && (
                  <ReviewEditor structure={structure} onChange={(review) => commitStructure({ ...structure, review })} />
                )}
                {selStep && (
                  <StepEditor
                    step={selStep}
                    sensors={sensors}
                    onStepChange={(patch) => updateStep(selStep.id, patch)}
                    onFieldChange={(fieldId, patch) => updateField(selStep.id, fieldId, patch)}
                    onFieldDelete={(fieldId) => deleteField(selStep.id, fieldId)}
                    onFieldsDragEnd={onFieldsDragEnd(selStep.id)}
                    onAddField={() => setPaletteOpen(true)}
                  />
                )}
              </>
            )}
          </SettingsCard>
        </div>
      </div>

      {paletteOpen && selStep && (
        <AddFieldPalette
          open
          usedSystemKeys={usedSystemKeys}
          onClose={() => setPaletteOpen(false)}
          onPick={(field) => addField(selStep.id, field)}
        />
      )}
    </div>
  );
}

// ─── Save status ────────────────────────────────────────────────────────────────

function SaveStatus({
  saving,
  failed,
  edited,
  onRetry,
}: {
  saving: boolean;
  failed: boolean;
  edited: boolean;
  onRetry: () => void;
}) {
  const base = "inline-flex items-center gap-1.5 text-xs";
  if (saving) {
    return (
      <span className={cn(base, "text-[var(--text-4)]")} aria-live="polite">
        <Spinner size="xs" tone="muted" />
        Saving…
      </span>
    );
  }
  if (failed) {
    return (
      <span className={cn(base, "text-[var(--danger-600)]")} aria-live="polite">
        Couldn&apos;t save
        <Button type="button" variant="tertiary" size="xs" onClick={onRetry}>
          Try again
        </Button>
      </span>
    );
  }
  return (
    <span className={cn(base, "text-[var(--text-4)]")} aria-live="polite">
      {edited ? (
        <>
          <span className="widget-status-dot widget-status-dot--success" />
          Saved
        </>
      ) : (
        "Changes save as you go"
      )}
    </span>
  );
}

// ─── Outline rows ───────────────────────────────────────────────────────────────

function OutlineItem({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: (props: React.ComponentProps<"svg">) => React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-[6px] px-2 py-2 text-left text-sm font-medium transition",
        active ? "bg-[var(--brand-200)] text-[var(--brand-800)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]",
      )}
    >
      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-[var(--brand-700)]" : "text-[var(--text-4)]")} />
      <span className="min-w-0">{label}</span>
    </button>
  );
}

function SortableStepRow({
  step,
  index,
  active,
  onSelect,
  onDelete,
}: {
  step: OnboardingStepDef;
  index: number;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "flex items-center gap-1.5 rounded-[8px] px-2 py-1.5 transition",
        active ? "bg-[var(--brand-200)]" : "hover:bg-[var(--surface-1)]",
        isDragging && "opacity-60",
      )}
    >
      <button
        type="button"
        className="cursor-grab text-[var(--text-4)] hover:text-[var(--text-2)] active:cursor-grabbing"
        {...attributes}
        {...listeners}
        aria-label={`Drag to reorder ${step.title || "step"}`}
      >
        <Bars2Icon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "min-w-0 flex-1 truncate text-left text-sm",
          active ? "font-semibold text-[var(--brand-800)]" : "text-[var(--text-2)]",
        )}
      >
        <span className="text-xs text-[var(--text-4)]">{index}. </span>
        {step.title || "Untitled"}
      </button>
      {/* Always visible (a hover-only control can't be found on a touch screen), but quiet. */}
      <button
        type="button"
        onClick={onDelete}
        className="text-[var(--text-4)] opacity-60 transition hover:text-[var(--danger-500)] hover:opacity-100 focus-visible:opacity-100"
        aria-label={`Delete ${step.title || "step"}`}
      >
        <TrashIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ─── Welcome / Review editors ─────────────────────────────────────────────────

function LabeledInput({
  label,
  value,
  onChange,
  placeholder,
  textarea,
  rows,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  textarea?: boolean;
  rows?: number;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="app-field-label">{label}</span>
      {textarea ? (
        <textarea className="app-textarea text-base sm:text-sm" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows ?? 3} />
      ) : (
        <input className="app-input text-base sm:text-sm" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      )}
    </label>
  );
}

function WelcomeEditor({
  structure,
  onChange,
}: {
  structure: OnboardingFormStructure;
  onChange: (welcome: OnboardingFormStructure["welcome"]) => void;
}) {
  const w = structure.welcome;
  const patch = (p: Partial<OnboardingFormStructure["welcome"]>) => onChange({ ...w, ...p });
  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--text-3)]">The first page clients see, before the form starts.</p>
      <LabeledInput label="Title" value={w.heading} onChange={(v) => patch({ heading: v })} />
      <LabeledInput label="Line above the title" value={w.eyebrow ?? ""} onChange={(v) => patch({ eyebrow: v })} placeholder="Onboarding · ~3 mins" />
      <LabeledInput label="Sub-heading" value={w.subheading ?? ""} onChange={(v) => patch({ subheading: v })} textarea rows={2} />
      <div className="space-y-2">
        <span className="app-field-label">Bullets</span>
        {w.bullets.map((b, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              aria-label={`Bullet ${i + 1}`}
              className="app-input text-base sm:text-sm"
              value={b}
              onChange={(e) => patch({ bullets: w.bullets.map((x, j) => (j === i ? e.target.value : x)) })}
            />
            <button
              type="button"
              onClick={() => patch({ bullets: w.bullets.filter((_, j) => j !== i) })}
              className="text-[var(--text-4)] hover:text-[var(--danger-500)]"
              aria-label="Remove bullet"
            >
              <TrashIcon className="h-4 w-4" />
            </button>
          </div>
        ))}
        {w.bullets.length < 8 && (
          <Button
            type="button"
            variant="tertiary"
            size="xs"
            leadingIcon={<PlusIcon className="h-3.5 w-3.5" />}
            onClick={() => patch({ bullets: [...w.bullets, ""] })}
          >
            Add bullet
          </Button>
        )}
      </div>
      <LabeledInput label="Button label" value={w.ctaLabel ?? ""} onChange={(v) => patch({ ctaLabel: v })} placeholder="Get started" />
    </div>
  );
}

function ReviewEditor({
  structure,
  onChange,
}: {
  structure: OnboardingFormStructure;
  onChange: (review: OnboardingFormStructure["review"]) => void;
}) {
  const r = structure.review;
  const patch = (p: Partial<OnboardingFormStructure["review"]>) => onChange({ ...r, ...p });
  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--text-3)]">
        The last screen lists every answer for the client to check. Edit the words around that list.
      </p>
      <LabeledInput label="Intro line" value={r.blurb ?? ""} onChange={(v) => patch({ blurb: v })} placeholder="Quick check before you send…" />
      <LabeledInput label="Reassurance note" value={r.legal ?? ""} onChange={(v) => patch({ legal: v })} textarea rows={2} />
      <LabeledInput label="Small print by Submit" value={r.agreement ?? ""} onChange={(v) => patch({ agreement: v })} textarea rows={3} />
    </div>
  );
}

// ─── Step editor ────────────────────────────────────────────────────────────────

function StepEditor({
  step,
  sensors,
  onStepChange,
  onFieldChange,
  onFieldDelete,
  onFieldsDragEnd,
  onAddField,
}: {
  step: OnboardingStepDef;
  sensors: ReturnType<typeof useSensors>;
  onStepChange: (patch: Partial<OnboardingStepDef>) => void;
  onFieldChange: (fieldId: string, patch: Partial<OnboardingFieldDef>) => void;
  onFieldDelete: (fieldId: string) => void;
  onFieldsDragEnd: (event: DragEndEvent) => void;
  onAddField: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <LabeledInput label="Step title" value={step.title} onChange={(v) => onStepChange({ title: v })} />
      <LabeledInput label="Intro paragraph" value={step.blurb ?? ""} onChange={(v) => onStepChange({ blurb: v })} textarea rows={2} />

      <div className="space-y-2">
        <span className="app-field-label">Fields</span>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onFieldsDragEnd}>
          <SortableContext items={step.fields.map((f) => f.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-1.5">
              {step.fields.map((field) => (
                <SortableFieldRow
                  key={field.id}
                  field={field}
                  expanded={expanded === field.id}
                  onToggle={() => setExpanded(expanded === field.id ? null : field.id)}
                  onChange={(patch) => onFieldChange(field.id, patch)}
                  onDelete={() => onFieldDelete(field.id)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
        {step.fields.length === 0 && (
          <p className="rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-4 text-center text-xs text-[var(--text-4)]">
            No fields yet.
          </p>
        )}
        <button
          type="button"
          onClick={onAddField}
          className="flex w-full items-center gap-2 rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-2 text-xs font-medium text-[var(--text-3)] transition hover:border-[var(--brand-300)] hover:text-[var(--brand-700)]"
        >
          <PlusIcon className="h-4 w-4" />
          Add field
        </button>
      </div>
    </div>
  );
}

function SortableFieldRow({
  field,
  expanded,
  onToggle,
  onChange,
  onDelete,
}: {
  field: OnboardingFieldDef;
  expanded: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<OnboardingFieldDef>) => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: field.id });
  const meta = fieldTypeMeta(field.type);
  const isSystem = Boolean(field.systemKey);
  const isRecommended = field.systemKey ? RECOMMENDED.has(field.systemKey) : false;
  const title = field.label || meta.displayName;
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)]", isDragging && "opacity-60")}
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <button
          type="button"
          className="cursor-grab text-[var(--text-4)] hover:text-[var(--text-2)] active:cursor-grabbing"
          {...attributes}
          {...listeners}
          aria-label={`Drag to reorder ${title}`}
        >
          <Bars2Icon className="h-4 w-4" />
        </button>
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {expanded ? <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" /> : <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />}
          <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-2)]">{title}</span>
          <span className="shrink-0 rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-1)] px-1.5 py-0.5 text-[11px] text-[var(--text-4)]">
            {isSystem ? "Client record" : meta.displayName}
          </span>
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="text-[var(--text-4)] opacity-60 transition hover:text-[var(--danger-500)] hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Delete ${title}`}
        >
          <TrashIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      {expanded && (
        <div className="space-y-3 border-t border-[var(--border-3)] px-3 py-3">
          <FieldEditor field={field} onChange={onChange} />
          {isRecommended && (
            <p className="flex items-start gap-1.5 text-[11px] text-[var(--warning-text)]">
              <ExclamationTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Recommended. Without it, new client records may be incomplete.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Field editor ─────────────────────────────────────────────────────────────

function FieldEditor({ field, onChange }: { field: OnboardingFieldDef; onChange: (patch: Partial<OnboardingFieldDef>) => void }) {
  const meta = fieldTypeMeta(field.type);
  const cfg = field.config ?? {};
  const setCfg = (p: Partial<NonNullable<OnboardingFieldDef["config"]>>) => onChange({ config: { ...cfg, ...p } });

  if (field.type === "static") {
    return (
      <div className="space-y-3">
        <LabeledInput label="Heading (optional)" value={field.label} onChange={(v) => onChange({ label: v })} placeholder="Section heading" />
        <LabeledInput label="Body text" value={cfg.body ?? ""} onChange={(v) => setCfg({ body: v })} textarea rows={3} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <LabeledInput label="Label" value={field.label} onChange={(v) => onChange({ label: v })} />
      {field.type === "bank_details" ? (
        <p className="text-[11px] text-[var(--text-4)]">
          Bank details are stored encrypted. The account number and sort code boxes are built in.
        </p>
      ) : (
        <>
          <LabeledInput label="Hint (optional)" value={field.hint ?? ""} onChange={(v) => onChange({ hint: v })} />
          {meta.takesInput && (
            <LabeledInput label="Placeholder (optional)" value={field.placeholder ?? ""} onChange={(v) => onChange({ placeholder: v })} />
          )}
          {(field.type === "select" || field.type === "multiselect") && (
            <OptionsEditor options={field.options ?? []} onChange={(options) => onChange({ options })} />
          )}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            {REQUIRABLE.has(field.type) && (
              <div className="flex items-center gap-2">
                <Switch
                  checked={Boolean(field.required)}
                  onChange={(required) => onChange({ required })}
                  label="Required"
                />
                <span className="text-sm text-[var(--text-2)]">Required</span>
              </div>
            )}
            {WIDTH_TYPES.has(field.type) && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-[var(--text-2)]">Width</span>
                <Segmented
                  label="Width"
                  value={cfg.width ?? "full"}
                  onChange={(width) => setCfg({ width })}
                  options={[
                    { value: "full", label: "Full" },
                    { value: "half", label: "Half" },
                  ]}
                />
              </div>
            )}
          </div>
          {field.systemKey && (
            <p className="text-[11px] text-[var(--text-4)]">The answer is saved on the client record.</p>
          )}
        </>
      )}
    </div>
  );
}

// ─── Preview ────────────────────────────────────────────────────────────────────

const PREVIEW_BANK: BankInput = {
  accountHolder: "",
  bankName: "",
  sortCode: "",
  accountNumber: "",
  iban: "",
  swiftBic: "",
  currency: "GBP",
};
const PREVIEW_BANK_SUMMARY: BankSummary = { onFile: false, currency: null, accountNumberLast4: null };

/**
 * One screen of the client's onboarding flow, drawn with the copy being edited. Mirrors the
 * live page (`src/app/onboarding/[token]/onboarding-flow.tsx`): the welcome screen shows the
 * title on the blue panel AND the line above / sub-heading beside it, and the review screen
 * shows the intro, the answer list, the reassurance note and the small print.
 */
function StepPreview({
  structure,
  selStep,
  sel,
  answers,
  setAnswer,
}: {
  structure: OnboardingFormStructure;
  selStep: OnboardingStepDef | null;
  sel: Selection;
  answers: OnboardingAnswers;
  setAnswer: (id: string, value: OnboardingAnswerValue) => void;
}) {
  const ids = useMemo(() => fieldIdSet(structure), [structure]);
  const bank = { input: PREVIEW_BANK, setBank: () => () => {}, summary: PREVIEW_BANK_SUMMARY };

  if (sel.kind === "welcome") {
    const w = structure.welcome;
    return (
      <div className="space-y-6">
        <div
          className="rounded-[10px] px-5 py-6 text-white"
          style={{ background: "linear-gradient(140deg, var(--brand-700) 0%, var(--brand-800) 100%)" }}
        >
          <p className="text-2xl leading-tight tracking-[-0.02em]" style={{ fontFamily: "var(--font-display)" }}>
            {w.heading || "Title"}
          </p>
        </div>
        <div className="space-y-2">
          {w.eyebrow ? (
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-4)]">{w.eyebrow}</p>
          ) : null}
          {w.subheading ? <h2 className="text-xl font-semibold text-[var(--text-1)]">{w.subheading}</h2> : null}
        </div>
        {w.bullets.length > 0 && (
          <ul className="space-y-3 text-sm leading-relaxed text-[var(--text-3)]">
            {w.bullets.map((b, i) => (
              <li key={i} className="flex gap-2">
                <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-700)]" />
                {b}
              </li>
            ))}
          </ul>
        )}
        <Button variant="primary" className="app-button-md w-full" disabled>
          {w.ctaLabel || "Get started"}
        </Button>
      </div>
    );
  }

  if (sel.kind === "review" || !selStep) {
    const r = structure.review;
    return (
      <div className="space-y-4">
        {r.blurb ? <p className="text-sm text-[var(--text-3)]">{r.blurb}</p> : null}
        <ul className="divide-y divide-[var(--border-3)] rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
          {structure.steps.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]">{s.title || "Untitled"}</p>
                <p className="truncate text-sm text-[var(--text-2)]">The client&apos;s answers</p>
              </div>
              <span className="app-button app-button-tertiary app-button-xs" aria-hidden>
                Edit
              </span>
            </li>
          ))}
        </ul>
        {r.legal ? (
          <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-3 text-xs leading-relaxed text-[var(--text-3)]">
            {r.legal}
          </div>
        ) : null}
        {r.agreement ? <p className="text-xs leading-relaxed text-[var(--text-4)]">{r.agreement}</p> : null}
      </div>
    );
  }

  const visible = selStep.fields.filter((f) => isFieldVisible(f, answers, ids));
  return (
    <div className="space-y-4">
      {selStep.blurb ? <p className="text-sm text-[var(--text-3)]">{selStep.blurb}</p> : null}
      <div className="flex flex-wrap gap-4">
        {visible.map((field) => (
          <div key={field.id} className={field.config?.width === "half" ? "w-full sm:w-[calc(50%-0.5rem)]" : "w-full"}>
            <FieldRenderer field={field} answers={answers} setAnswer={setAnswer} readOnly={false} bank={bank} />
          </div>
        ))}
        {visible.length === 0 && <p className="text-sm text-[var(--text-4)]">No fields to preview.</p>}
      </div>
    </div>
  );
}
