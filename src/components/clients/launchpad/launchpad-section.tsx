"use client";

/**
 * The Launchpad wiki section — one component for both audiences.
 *
 * `mode: "internal"` is the Gitwork team in `/app/portal/[slug]/wiki`, writing by
 * client slug; `mode: "public"` is the client on their own share link, writing by
 * token. One component rather than two, so the two views can never tell different
 * stories about what is outstanding — the defect §42.4 had to fix retroactively when
 * Care's two UIs disagreed.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRightIcon, PlusIcon, RocketLaunchIcon } from "@heroicons/react/24/outline";
import { useToast } from "@/components/ui/toast";
import {
  enabledModulesOf,
  isModuleEnabled,
  outstandingSummary,
  trackedItems,
} from "@/lib/launchpad/structure";
import { isFieldVisible } from "@/lib/onboarding/structure";
import { fieldIdSet } from "@/lib/launchpad/structure";
import { isCustomItem } from "@/lib/launchpad/custom-items";
import { launchpadFileUrl, type LaunchpadCustomItemInput } from "@/lib/api";
import {
  useAddLaunchpadCustomItem,
  useDeleteLaunchpadFile,
  useDeletePublicLaunchpadFile,
  useRemoveLaunchpadCustomItem,
  useUpdateLaunchpadCustomItem,
  useUploadLaunchpadFile,
  useUploadPublicLaunchpadFile,
  useApproveLaunchpadDoc,
  useApprovePublicLaunchpadDoc,
  useSaveLaunchpadAnswers,
  useSavePublicLaunchpadAnswers,
  useSetLaunchpadModules,
  useUpdateLaunchpadDoc,
  useUpdateLaunchpadItem,
  useUpdatePublicLaunchpadDoc,
  useUpdatePublicLaunchpadItem,
} from "@/hooks/use-launchpad";
import { LaunchpadFieldRenderer, type LaunchpadFileControls } from "./launchpad-field";
import { CustomItemForm } from "./launchpad-custom-item-form";
import { LaunchpadDocPanel } from "./launchpad-doc-panel";
import type { OnboardingAnswerValue, OnboardingFieldDef } from "@/types/onboarding";
import type { LaunchpadDTO, LaunchpadDocKey, LaunchpadFieldDef } from "@/types/launchpad";
import { Spinner } from "@/components/ui/motion/spinner";
import type { LaunchpadDocPatch, LaunchpadItemPatch } from "@/lib/api";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";

// ─── Progress readout ─────────────────────────────────────────────────────────

function ProgressPanel({ launchpad }: { launchpad: LaunchpadDTO }) {
  const { completeness } = launchpad;
  const summary = outstandingSummary(completeness, 4);
  const done = completeness.needed === 0 && completeness.total > 0;

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">01</span>
          {" // LAUNCHPAD"}
        </span>
        <span className="widget-header__right" style={{ fontFamily: MONO }}>
          {completeness.provided + completeness.na} / {completeness.total} RESOLVED
        </span>
      </div>
      <div className="p-4 sm:p-5">
        {/**
         * Leads with the INSTRUCTION, not the statistic.
         *
         * This was two 40px figures side by side ("0%" and "3"), which told a client
         * the score without telling them the task — and "0%" as the first thing on the
         * page reads as failure rather than as a starting point. The figure is still
         * here, as the count inside the sentence and as the bar; it just isn't the
         * headline any more.
         */}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p
            className="text-[28px] leading-tight text-[var(--text-1)]"
            style={{ fontFamily: "var(--font-display), Georgia, serif" }}
          >
            {done ? (
              "Everything's in."
            ) : completeness.total === 0 ? (
              "Nothing needed yet."
            ) : (
              <>
                {completeness.needed} thing{completeness.needed === 1 ? "" : "s"} still to
                send us
              </>
            )}
          </p>
          <span className="widget-data-label text-[var(--text-4)]">
            {completeness.provided + completeness.na} of {completeness.total} done
          </span>
        </div>

        {summary ? (
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-2)]">{summary}</p>
        ) : done ? (
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-3)]">
            Thanks — nothing here is holding the build up.
          </p>
        ) : null}

        <div className="mt-4 widget-progress" aria-hidden="true">
          <div
            className="widget-progress__fill"
            style={{ width: `${completeness.percent}%` }}
          />
        </div>
      </div>
    </section>
  );
}

// ─── Detail fields (collapsed) ────────────────────────────────────────────────

/** The same answer, give or take spaces at the ends (the server trims) and blank versus unset. */
function sameAnswer(a: OnboardingAnswerValue | undefined, b: OnboardingAnswerValue | undefined): boolean {
  const norm = (v: OnboardingAnswerValue | undefined) => JSON.stringify((typeof v === "string" ? v.trim() : v) || null);
  return norm(a) === norm(b);
}

/** Fields people type into, as opposed to pick from: these save on leaving, not on each change. */
const TYPED_FIELDS: ReadonlySet<string> = new Set(["short_text", "long_text", "email", "phone", "url", "number"]);

/**
 * The plain inputs of a module — company details, contacts, a credential channel —
 * behind a disclosure.
 *
 * These are NOT counted in completeness (only `checklist_item`s are), so ten of them
 * with always-on helper text was most of the page's height while contributing nothing
 * to the figure the header reports. Collapsed by default; the summary carries the
 * signal so nothing is actually hidden — "4 still blank" in warning tone is what tells
 * a client to open it.
 */
function DetailFields({
  fields,
  answers,
  setAnswer,
  patchItem,
  audience,
}: {
  fields: LaunchpadFieldDef[];
  answers: LaunchpadDTO["answers"];
  setAnswer: (id: string, value: OnboardingAnswerValue) => void;
  patchItem: (itemId: string, patch: LaunchpadItemPatch) => void;
  audience: "client" | "team";
}) {
  // What's being typed, saved on leaving the field: a save per keystroke lost letters, and an
  // email address was refused at its first one. It stays until the saved answer matches it, so a
  // failed save keeps the words on screen.
  const [draft, setDraft] = useState<LaunchpadDTO["answers"]>({});
  const shown = useMemo(() => ({ ...answers, ...draft }), [answers, draft]);
  useEffect(() => {
    setDraft((d) => {
      const left = Object.entries(d).filter(([id, v]) => !sameAnswer(answers[id], v));
      return left.length === Object.keys(d).length ? d : Object.fromEntries(left);
    });
  }, [answers]);
  const edit = (field: LaunchpadFieldDef, id: string, value: OnboardingAnswerValue) => {
    if (field.type === "link") return setAnswer(id, value); // has its own draft
    setDraft((d) => ({ ...d, [id]: value }));
    if (!TYPED_FIELDS.has(field.type)) setAnswer(id, value);
  };
  const commit = (field: LaunchpadFieldDef) => {
    if (!TYPED_FIELDS.has(field.type) || !(field.id in draft)) return;
    if (!sameAnswer(answers[field.id], draft[field.id])) setAnswer(field.id, draft[field.id] ?? null);
  };

  const answerable = fields.filter((f) => f.type !== "static");
  const filled = answerable.filter((f) => {
    const v = answers[f.id];
    return typeof v === "string" ? v.trim() !== "" : v != null && v !== false;
  }).length;
  const blank = answerable.length - filled;
  // Open on first render when there is something to do, so a client with blanks isn't
  // asked to go hunting — but closed once it is done, which is the common case after
  // prefill.
  const [open, setOpen] = useState(blank > 0 && blank === answerable.length);

  return (
    <div className="rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-1)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
      >
        <ChevronRightIcon
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-4)] transition-transform ${open ? "rotate-90" : ""}`}
        />
        <span className="min-w-0 flex-1 text-sm font-medium text-[var(--text-2)]">
          Your details
        </span>
        <span
          className={`shrink-0 text-[10px] font-semibold uppercase tracking-wide ${
            blank > 0 ? "text-[var(--warning-text)]" : "text-[var(--text-4)]"
          }`}
          style={{ fontFamily: MONO }}
        >
          {blank > 0 ? `${blank} still blank` : `all ${answerable.length} filled in`}
        </span>
      </button>

      {open ? (
        <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-1)] p-3 sm:grid-cols-2">
          {fields.map((field) => (
            <div
              key={field.id}
              className={field.config?.width === "half" ? "" : "sm:col-span-2"}
              onBlur={() => commit(field)}
            >
              <LaunchpadFieldRenderer
                field={field}
                answers={shown}
                itemState={undefined}
                setAnswer={(id, value) => edit(field, id, value)}
                patchItem={patchItem}
                readOnly={false}
                audience={audience}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ─── Module toggles (internal only) ───────────────────────────────────────────

function ModuleToggles({
  launchpad,
  onToggle,
  busy,
}: {
  launchpad: LaunchpadDTO;
  onToggle: (next: string[]) => void;
  busy: boolean;
}) {
  const toggleable = launchpad.structure.modules.filter((m) => !m.alwaysOn);
  if (toggleable.length === 0) return null;

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">02</span>
          {" // WHAT THIS PROJECT NEEDS"}
        </span>
      </div>
      <div className="p-4 sm:p-5">
        <p className="mb-3 text-xs text-[var(--text-3)]">
          Switch on only what this engagement actually involves. A module that is off is not
          counted against the client.
        </p>
        <div className="flex flex-wrap gap-2">
          {toggleable.map((module) => {
            const on = launchpad.enabledModules.includes(module.id);
            return (
              <button
                key={module.id}
                type="button"
                disabled={busy}
                aria-pressed={on}
                onClick={() =>
                  onToggle(
                    on
                      ? launchpad.enabledModules.filter((id) => id !== module.id)
                      : [...launchpad.enabledModules, module.id],
                  )
                }
                className={[
                  "rounded-[6px] border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition disabled:opacity-50",
                  on
                    ? "border-[var(--brand-300)] bg-[var(--surface-brand)] text-[var(--brand-800)]"
                    : "border-[var(--border-1)] bg-[var(--surface-1)] text-[var(--text-4)] hover:text-[var(--text-2)]",
                ].join(" ")}
                style={{ fontFamily: MONO }}
              >
                {module.title}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ─── Custom item actions (internal only) ──────────────────────────────────────

/** The Edit / Remove row on a requirement Gitwork added for this client. Remove
 *  confirms in place — it only drops the requirement from this client's kit (their
 *  status, link and files are kept), but a stray click should still cost two. */
function CustomItemActions({
  confirming,
  busy,
  onEdit,
  onRemove,
  onCancelRemove,
}: {
  confirming: boolean;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onCancelRemove: () => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span
        className="rounded-[4px] border border-[var(--border-1)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--text-4)]"
        style={{ fontFamily: MONO }}
      >
        This client only
      </span>
      {confirming ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            className="text-[11px] font-semibold text-[var(--danger-500)] hover:underline"
          >
            Remove from this client?
          </button>
          <button
            type="button"
            onClick={onCancelRemove}
            className="text-[11px] text-[var(--text-3)] hover:underline"
          >
            Keep
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={onEdit}
            className="text-[11px] text-[var(--text-3)] hover:text-[var(--text-1)] hover:underline"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="text-[11px] text-[var(--text-3)] hover:text-[var(--danger-500)] hover:underline"
          >
            Remove
          </button>
        </>
      )}
    </div>
  );
}

// ─── The section ──────────────────────────────────────────────────────────────

export function LaunchpadSection({
  launchpad: initial,
  slug,
  token,
  mode,
}: {
  launchpad: LaunchpadDTO;
  slug: string;
  token?: string;
  mode: "internal" | "public";
}) {
  const isInternal = mode === "internal";
  const toast = useToast();

  /**
   * The public view holds the returned DTO locally — there is no React Query cache
   * behind a server-rendered token page, and every write returns the whole payload
   * so completeness and the item list stay in step with one another. The internal
   * view re-reads from the invalidated wiki query instead.
   */
  const [local, setLocal] = useState<LaunchpadDTO>(initial);
  const launchpad = isInternal ? initial : local;

  const updateItemInternal = useUpdateLaunchpadItem(slug);
  const updateItemPublic = useUpdatePublicLaunchpadItem(token ?? "");
  const answersInternal = useSaveLaunchpadAnswers(slug);
  const answersPublic = useSavePublicLaunchpadAnswers(token ?? "");
  const docInternal = useUpdateLaunchpadDoc(slug);
  const docPublic = useUpdatePublicLaunchpadDoc(token ?? "");
  const approveInternal = useApproveLaunchpadDoc(slug);
  const approvePublic = useApprovePublicLaunchpadDoc(token ?? "");
  const setModules = useSetLaunchpadModules(slug);
  const addCustom = useAddLaunchpadCustomItem(slug);
  const updateCustom = useUpdateLaunchpadCustomItem(slug);
  const removeCustom = useRemoveLaunchpadCustomItem(slug);
  const uploadInternal = useUploadLaunchpadFile(slug);
  const uploadPublic = useUploadPublicLaunchpadFile(token ?? "");
  const deleteFileInternal = useDeleteLaunchpadFile(slug);
  const deleteFilePublic = useDeletePublicLaunchpadFile(token ?? "");

  /** Which module has its "Add requirement" form open, and which custom item is
   *  being edited. Internal view only. */
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const busy =
    updateItemInternal.isPending ||
    updateItemPublic.isPending ||
    answersInternal.isPending ||
    answersPublic.isPending ||
    docInternal.isPending ||
    docPublic.isPending ||
    approveInternal.isPending ||
    approvePublic.isPending ||
    setModules.isPending ||
    addCustom.isPending ||
    updateCustom.isPending ||
    removeCustom.isPending ||
    deleteFileInternal.isPending ||
    deleteFilePublic.isPending;

  /** One error path for every write — a silent failure on a checklist is worse than
   *  on most surfaces, because the client believes they have told us something. */
  const report = useCallback(
    (err: unknown) => {
      const message =
        err instanceof Error ? err.message : "Something went wrong — please try again.";
      toast.error(message);
    },
    [toast],
  );

  const applyResult = useCallback(
    (result: { launchpad: LaunchpadDTO }) => {
      if (!isInternal) setLocal(result.launchpad);
    },
    [isInternal],
  );

  const savedAnswers = useRef(launchpad.answers);
  savedAnswers.current = launchpad.answers;

  /** One write at a time, in order: each save rewrites the answers it read, so two at once could
   *  put back what the other had just changed. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(write: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(write);
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  const patchItem = useCallback(
    (itemId: string, patch: LaunchpadItemPatch) => {
      enqueue(() =>
        isInternal
          ? updateItemInternal.mutateAsync({ itemId, patch })
          : updateItemPublic.mutateAsync({ itemId, patch }),
      )
        .then(applyResult)
        .catch(report);
    },
    [enqueue, isInternal, updateItemInternal, updateItemPublic, applyResult, report],
  );

  const setAnswer = useCallback(
    (id: string, value: OnboardingAnswerValue) => {
      const before = savedAnswers.current[id];
      enqueue(() =>
        isInternal
          ? answersInternal.mutateAsync({ [id]: value })
          : answersPublic.mutateAsync({ [id]: value }),
      )
        .then((result) => {
          applyResult(result);
          // The server leaves out an answer it can't accept and says nothing: say it here.
          if (!sameAnswer(value, before) && sameAnswer(result.launchpad.answers[id], before)) {
            toast.error("That answer wasn't saved", "Check it's complete, then leave the box to save it again.");
          }
        })
        .catch(report);
    },
    [enqueue, isInternal, answersInternal, answersPublic, applyResult, report, toast],
  );

  const patchDoc = useCallback(
    (docKey: LaunchpadDocKey, patch: LaunchpadDocPatch) => {
      enqueue(() =>
        isInternal
          ? docInternal.mutateAsync({ docKey, patch })
          : docPublic.mutateAsync({ docKey, patch }),
      )
        .then(applyResult)
        .catch(report);
    },
    [enqueue, isInternal, docInternal, docPublic, applyResult, report],
  );

  const approveDoc = useCallback(
    (docKey: LaunchpadDocKey, approved: boolean) => {
      const run = isInternal
        ? approveInternal.mutateAsync({ docKey, approved })
        : approvePublic.mutateAsync({ docKey, approved });
      run
        .then((result) => {
          applyResult(result);
          toast.success(approved ? "Marked as approved." : "Approval withdrawn.");
        })
        .catch(report);
    },
    [isInternal, approveInternal, approvePublic, applyResult, report, toast],
  );

  /** Files for one requirement — upload, download and remove, for either audience.
   *  `onUpload` rethrows so the item can show the reason inline next to the button. */
  const fileControlsFor = useCallback(
    (itemId: string): LaunchpadFileControls => {
      const scope = isInternal ? { slug } : { token: token ?? "" };
      return {
        hrefFor: (fileId) => launchpadFileUrl(scope, itemId, fileId),
        onUpload: async (file) => {
          const result = isInternal
            ? await uploadInternal.mutateAsync({ itemId, file })
            : await uploadPublic.mutateAsync({ itemId, file });
          applyResult(result);
        },
        onDelete: (fileId) => {
          const run = isInternal
            ? deleteFileInternal.mutateAsync({ itemId, fileId })
            : deleteFilePublic.mutateAsync({ itemId, fileId });
          run.then(applyResult).catch(report);
        },
      };
    },
    [
      isInternal,
      slug,
      token,
      uploadInternal,
      uploadPublic,
      deleteFileInternal,
      deleteFilePublic,
      applyResult,
      report,
    ],
  );

  const submitNewItem = useCallback(
    async (moduleId: string, item: LaunchpadCustomItemInput) => {
      await addCustom.mutateAsync({ moduleId, item });
      setAddingTo(null);
      toast.success("Requirement added for this client.");
    },
    [addCustom, toast],
  );

  const submitEdit = useCallback(
    async (itemId: string, item: LaunchpadCustomItemInput) => {
      await updateCustom.mutateAsync({ itemId, patch: item });
      setEditing(null);
    },
    [updateCustom],
  );

  const itemStates = useMemo(
    () => new Map(launchpad.items.map((i) => [i.itemId, i])),
    [launchpad.items],
  );

  const knownIds = useMemo(() => fieldIdSet(launchpad.structure), [launchpad.structure]);
  const modules = enabledModulesOf(launchpad.structure, launchpad.enabledModules);

  if (!launchpad.assigned) {
    return (
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label" style={{ fontFamily: MONO }}>
            <span className="widget-header__label--number">01</span>
            {" // LAUNCHPAD"}
          </span>
        </div>
        <div className="flex flex-col items-center gap-3 p-10 text-center">
          <RocketLaunchIcon className="h-8 w-8 text-[var(--text-4)]" />
          <p className="text-sm text-[var(--text-3)]">
            {isInternal
              ? "No Launchpad set up for this client yet. Switching the section on assigns the default template."
              : "Your Launchpad is being set up. We'll let you know the moment it's ready."}
          </p>
        </div>
      </section>
    );
  }

  // Docs are numbered after the checklist modules, continuing one sequence across
  // the whole screen — the numbering is per screen, not per column (§42.14).
  const docStartIndex = (isInternal ? 3 : 2) + modules.length;

  return (
    <div className="space-y-3">
      {/* Every Launchpad write saves on its own (a status pick, a typed answer, a doc edit), and
          none of those controls has room for a spinner, so one shared "Saving…" note shows
          while any of them is in flight. Above the Desk drawer's 48px bar. */}
      {busy ? (
        <div
          role="status"
          className="fixed bottom-16 right-6 z-40 inline-flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-1.5 text-xs font-medium text-[var(--text-2)] shadow-[0_8px_24px_-6px_rgba(0,0,0,0.2)]"
        >
          <Spinner size="sm" tone="brand" />
          Saving…
        </div>
      ) : null}
      {/* Two short cards side by side from xl. Below that they stack — the module
          toggles wrap to three rows on a narrow column and would squeeze the
          progress readout's stat figures. */}
      <div
        className={
          isInternal ? "grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""
        }
      >
        <ProgressPanel launchpad={launchpad} />

        {isInternal ? (
          <ModuleToggles
            launchpad={launchpad}
            busy={busy}
            onToggle={(next) => {
              setModules.mutateAsync(next).catch(report);
            }}
          />
        ) : null}
      </div>

      {modules.map((module, moduleIndex) => {
        const number = (isInternal ? 3 : 2) + moduleIndex;
        const visible = module.fields.filter((field) =>
          isFieldVisible(
            field as unknown as OnboardingFieldDef,
            launchpad.answers,
            knownIds,
          ),
        );
        const checklist = visible.filter((f) => f.type === "checklist_item");
        const inputs = visible.filter(
          (f) => f.type !== "checklist_item" && f.type !== "legal_doc",
        );
        const moduleItems = trackedItems(
          { modules: [module] },
          [module.id, ...launchpad.enabledModules],
          launchpad.answers,
        );
        const resolved = moduleItems.filter((f) => {
          const status = itemStates.get(f.id)?.status ?? "NEEDED";
          return status === "PROVIDED" || status === "NA";
        }).length;

        // An empty module still renders internally, so the team can add the first
        // requirement to it.
        if (visible.length === 0 && !isInternal) return null;

        return (
          <section key={module.id} className="widget-card">
            <div className="widget-header">
              <span className="widget-header__label" style={{ fontFamily: MONO }}>
                <span className="widget-header__label--number">
                  {String(number).padStart(2, "0")}
                </span>
                {` // ${module.title.toUpperCase()}`}
              </span>
              {moduleItems.length > 0 ? (
                <span className="widget-header__right" style={{ fontFamily: MONO }}>
                  {resolved} / {moduleItems.length}
                </span>
              ) : null}
            </div>
            <div className="space-y-4 p-4 sm:p-5">
              {module.blurb ? (
                <p className="text-xs leading-relaxed text-[var(--text-3)]">{module.blurb}</p>
              ) : null}

              {/**
               * ⚠️ REQUIREMENTS FIRST, details second — this order is the whole point
               * of the page and it shipped the wrong way round.
               *
               * Foundations carries 3 tracked requirements and 10 plain inputs, and the
               * inputs came first — so a client landed on ten form fields that do NOT
               * move the completeness figure, with the 3 things the header is actually
               * counting buried in ninth position. The number and the content disagreed
               * about what the page was for, which is why it read as heavy and unclear
               * rather than merely long.
               *
               * Two-up from xl. Not lg: a requirement card carries a label, a helper,
               * the three-way status picker AND a link field on one row, and below
               * ~1280 the picker wraps under the label. `items-start` so a card with a
               * long helper doesn't stretch its neighbour.
               */}
              {checklist.length > 0 ? (
                <div className="grid items-start gap-2 xl:grid-cols-2">
                  {checklist.map((field) => {
                    const custom = isInternal && isCustomItem(field);
                    if (custom && editing === field.id) {
                      return (
                        <CustomItemForm
                          key={field.id}
                          initial={{
                            label: field.label,
                            helper: field.helper ?? null,
                            ownedByClient: field.ownedByClient ?? null,
                          }}
                          submitLabel="Save"
                          busy={updateCustom.isPending}
                          onSubmit={(item) => submitEdit(field.id, item)}
                          onCancel={() => setEditing(null)}
                        />
                      );
                    }
                    return (
                      <LaunchpadFieldRenderer
                        key={field.id}
                        field={field}
                        answers={launchpad.answers}
                        itemState={itemStates.get(field.id)}
                        setAnswer={setAnswer}
                        patchItem={patchItem}
                        readOnly={false}
                        audience={isInternal ? "team" : "client"}
                        fileControls={fileControlsFor(field.id)}
                        customActions={
                          custom ? (
                            <CustomItemActions
                              confirming={confirmRemove === field.id}
                              busy={busy}
                              onEdit={() => {
                                setConfirmRemove(null);
                                setEditing(field.id);
                              }}
                              onRemove={() => {
                                if (confirmRemove !== field.id) {
                                  setConfirmRemove(field.id);
                                  return;
                                }
                                setConfirmRemove(null);
                                removeCustom
                                  .mutateAsync(field.id)
                                  .then(() => toast.success("Requirement removed."))
                                  .catch(report);
                              }}
                              onCancelRemove={() => setConfirmRemove(null)}
                            />
                          ) : undefined
                        }
                      />
                    );
                  })}
                </div>
              ) : null}

              {isInternal ? (
                addingTo === module.id ? (
                  <CustomItemForm
                    submitLabel="Add requirement"
                    busy={addCustom.isPending}
                    onSubmit={(item) => submitNewItem(module.id, item)}
                    onCancel={() => setAddingTo(null)}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setAddingTo(module.id);
                    }}
                    className="app-button app-button-tertiary app-button-xs"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    Add requirement
                  </button>
                )
              ) : null}

              {/* The plain inputs, behind a disclosure. Collapsed by default with a
                  filled-count summary, so the height they cost is opt-in but the signal
                  ("4 still blank") is not hidden. */}
              {inputs.length > 0 ? (
                <DetailFields
                  fields={inputs}
                  answers={launchpad.answers}
                  setAnswer={setAnswer}
                  patchItem={patchItem}
                  audience={isInternal ? "team" : "client"}
                />
              ) : null}
            </div>
          </section>
        );
      })}

      {launchpad.docs.map((doc, i) => (
        <LaunchpadDocPanel
          key={doc.docKey}
          doc={doc}
          index={docStartIndex + i}
          busy={busy}
          readOnly={false}
          onPatch={(patch) => patchDoc(doc.docKey, patch)}
          onApprove={(approved) => approveDoc(doc.docKey, approved)}
        />
      ))}
    </div>
  );
}

/** Re-exported so callers don't need to know which file the guard lives in. */
export { isModuleEnabled };
