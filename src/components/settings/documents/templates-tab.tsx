"use client";

/**
 * Settings → Documents → Templates. Every new document starts from a template; one per type is
 * the default. Built-in templates ship with Foundry and are read-only (duplicate to change one);
 * the workspace's own can be renamed, have sections added, removed and dragged into order, or be
 * deleted.
 *
 * The type list comes from the templates themselves rather than a hard-coded order, which had
 * quietly left Deck, Press and Grid templates off the page.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DocumentDuplicateIcon,
  MagnifyingGlassIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { apiFetch } from "@/lib/api";
import { cn } from "@/lib/format";
import { SECTION_REGISTRY, allSectionKeys, sectionsByCategory } from "@/lib/sections/registry";
import { DOCUMENT_TYPES, type DocumentType, type SectionKey } from "@/types/proposal";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { DragHandle, SortableList, SortableRow, reorder } from "@/components/proposals/sortable-list";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConfirmDialog } from "./confirm-dialog";
import { useLeaveGuard } from "./use-leave-guard";

interface TemplateRecord {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  documentType: DocumentType;
  isDefault: boolean;
  sections: unknown;
  workspaceId: string | null;
  createdAt: string;
  updatedAt: string;
  documentCount: number;
}

/** Exhaustive on purpose: a new DocumentType is a compile error here until it has a name. */
const DOC_TYPE_LABEL: Record<DocumentType, string> = {
  PROPOSAL: "Proposal",
  SLA: "Service Level Agreement",
  SOW: "Statement of Work",
  MSA: "Master Service Agreement",
  NDA: "Non-Disclosure Agreement",
  CO: "Change Order",
  DSA: "Data Sharing Agreement",
  HANDOVER: "Handover",
  REPORT: "Status Report",
  BRIEF: "Brief",
  DECK: "Deck",
  PRESS: "Press document",
  GRID: "Spreadsheet",
  OTHER: "Other document",
};

/** One template section as the API stores it. */
interface TemplateSection {
  key: string;
  title?: string;
  data?: unknown;
}

type BusyAction = "default" | "duplicate" | "save" | "delete";

function sectionsOf(template: TemplateRecord): TemplateSection[] {
  return Array.isArray(template.sections) ? (template.sections as TemplateSection[]) : [];
}

function sectionCount(n: number) {
  return `${n} section${n === 1 ? "" : "s"}`;
}

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

export function TemplatesTab() {
  const toast = useToast();
  const [templates, setTemplates] = useState<TemplateRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: string; action: BusyAction } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [discardPrompt, setDiscardPrompt] = useState<{ run: () => void } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TemplateRecord | null>(null);
  const scrollToId = useRef<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await apiFetch<{ templates: TemplateRecord[] }>("/api/templates");
      setTemplates(res.templates);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorText(error));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // After a duplicate opens its copy in the editor, bring the copy into view.
  useEffect(() => {
    const id = scrollToId.current;
    if (!id || editingId !== id) return;
    scrollToId.current = null;
    requestAnimationFrame(() => {
      document.getElementById(`template-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [editingId, templates]);

  /** Runs `run` now, or after asking, if the open editor has unsaved changes. */
  function leaveEditor(run: () => void) {
    if (editingId && editorDirty) setDiscardPrompt({ run });
    else run();
  }

  function closeEditor() {
    setEditingId(null);
    setEditorDirty(false);
  }

  async function handleSetDefault(template: TemplateRecord) {
    if (template.isDefault) return;
    setBusy({ id: template.id, action: "default" });
    try {
      await apiFetch(`/api/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      await reload();
      toast.success(`“${template.name}” is now the default`);
    } catch (error) {
      toast.error("Couldn't change the default", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  async function handleDuplicate(template: TemplateRecord) {
    setBusy({ id: template.id, action: "duplicate" });
    try {
      const res = await apiFetch<{ template: { id: string } }>(`/api/templates/${template.id}/duplicate`, {
        method: "POST",
      });
      await reload();
      scrollToId.current = res.template.id;
      setExpanded(null);
      setEditorDirty(false);
      setEditingId(res.template.id);
      toast.success("Copy made", "Rename it and change its sections below.");
    } catch (error) {
      toast.error("Couldn't duplicate the template", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  async function handleSave(
    template: TemplateRecord,
    patch: { name: string; description: string; sections: TemplateSection[] },
  ) {
    setBusy({ id: template.id, action: "save" });
    try {
      await apiFetch(`/api/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      closeEditor();
      await reload();
      toast.success("Template saved");
    } catch (error) {
      toast.error("Couldn't save the template", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(template: TemplateRecord) {
    setBusy({ id: template.id, action: "delete" });
    try {
      await apiFetch(`/api/templates/${template.id}`, { method: "DELETE" });
      setConfirmDelete(null);
      closeEditor();
      await reload();
      toast.success(`“${template.name}” deleted`);
    } catch (error) {
      toast.error("Couldn't delete the template", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  const groups = useMemo(() => {
    const byType = new Map<string, TemplateRecord[]>();
    for (const template of templates ?? []) {
      const list = byType.get(template.documentType) ?? [];
      list.push(template);
      byType.set(template.documentType, list);
    }
    const rank = (type: string) => {
      const i = (DOCUMENT_TYPES as readonly string[]).indexOf(type);
      return i === -1 ? DOCUMENT_TYPES.length : i;
    };
    return Array.from(byType.entries())
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([type, rows]) => ({ type, label: DOC_TYPE_LABEL[type as DocumentType] ?? "Other document", rows }));
  }, [templates]);

  if (templates === null) {
    return loadError ? (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-[var(--danger-500)]">Couldn&apos;t load templates. {loadError}</p>
        <Button type="button" variant="secondary" size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-[var(--text-3)]">Loading templates…</p>
    );
  }

  if (groups.length === 0) {
    return <p className="text-sm text-[var(--text-3)]">No templates yet.</p>;
  }

  return (
    <div className="space-y-6">
      {/* One section with a plain sub-head per document type, not a boxed card per type: most
          types have one template, and a dozen one-row cards read as a wall (seen live, Dec 2026).
          The default radio shows only where there is a choice to make. */}
      <SettingsCard title="By document type" description="New documents of each type start from its default.">
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.type} aria-label={group.label}>
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-[13px] font-semibold text-[var(--text-2)]">{group.label}</h3>
                {group.rows.length > 1 ? (
                  <span className="text-xs text-[var(--text-4)]">{group.rows.length} templates</span>
                ) : null}
              </div>
              <ul
                role={group.rows.length > 1 ? "radiogroup" : undefined}
                aria-label={group.rows.length > 1 ? `Default ${group.label} template` : undefined}
                className="mt-1.5 divide-y divide-[var(--border-3)] border-y border-[var(--border-3)]"
              >
                {group.rows.map((template) => {
                  const builtIn = template.workspaceId === null;
                  const sections = sectionsOf(template);
                  const isEditing = editingId === template.id && !builtIn;
                  const isOpen = expanded === template.id;
                  const rowBusy = busy?.id === template.id ? busy.action : null;
                  return (
                    <li key={template.id} id={`template-${template.id}`} className="scroll-mt-24">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                        {group.rows.length > 1 ? (
                          <input
                            type="radio"
                            name={`default-${group.type}`}
                            checked={template.isDefault}
                            onChange={() => void handleSetDefault(template)}
                            disabled={busy !== null}
                            aria-label={`Make “${template.name}” the default`}
                            title="Default for new documents of this type"
                            className="app-checkbox shrink-0 cursor-pointer disabled:cursor-wait"
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium text-[var(--text-1)]">{template.name}</p>
                            {template.isDefault ? <Badge tone="blue">Default</Badge> : null}
                            {builtIn ? <Badge tone="neutral">Built-in</Badge> : null}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--text-4)]">{sectionCount(sections.length)}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {builtIn ? (
                            <Button
                              type="button"
                              variant="tertiary"
                              size="sm"
                              aria-expanded={isOpen}
                              onClick={() => setExpanded(isOpen ? null : template.id)}
                            >
                              {isOpen ? "Hide sections" : "View sections"}
                            </Button>
                          ) : isEditing ? null : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              leadingIcon={<PencilIcon className="h-3.5 w-3.5" />}
                              onClick={() =>
                                leaveEditor(() => {
                                  setEditorDirty(false);
                                  setEditingId(template.id);
                                })
                              }
                            >
                              Edit
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="tertiary"
                            size="sm"
                            leadingIcon={<DocumentDuplicateIcon className="h-3.5 w-3.5" />}
                            loading={rowBusy === "duplicate"}
                            disabled={busy !== null && rowBusy !== "duplicate"}
                            onClick={() => leaveEditor(() => void handleDuplicate(template))}
                          >
                            Duplicate
                          </Button>
                        </div>
                      </div>

                      {isEditing ? (
                        <TemplateEditor
                          template={template}
                          sections={sections}
                          saving={rowBusy === "save"}
                          onDirtyChange={setEditorDirty}
                          onCancel={() => leaveEditor(closeEditor)}
                          onSave={(patch) => void handleSave(template, patch)}
                          onDelete={() => setConfirmDelete(template)}
                        />
                      ) : builtIn && isOpen ? (
                        <div className="border-t border-[var(--border-3)] bg-[var(--surface-1)] px-4 py-3">
                          <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--text-2)]">
                            {sections.map((section, index) => (
                              <li key={index}>
                                {section.title || SECTION_REGISTRY[section.key as SectionKey]?.displayName || "Untitled section"}
                              </li>
                            ))}
                          </ol>
                          <p className="mt-3 text-xs text-[var(--text-4)]">
                            Built-in templates can&apos;t be changed. Duplicate it to make your own.
                          </p>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </SettingsCard>

      <ConfirmDialog
        open={discardPrompt !== null}
        title="Discard your changes?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onClose={() => setDiscardPrompt(null)}
        onConfirm={() => {
          const run = discardPrompt?.run;
          setDiscardPrompt(null);
          closeEditor();
          run?.();
        }}
      >
        This template has changes you haven&apos;t saved.
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete this template?"
        confirmLabel="Delete template"
        busy={busy?.action === "delete"}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && void handleDelete(confirmDelete)}
      >
        &ldquo;{confirmDelete?.name}&rdquo; will be deleted. Documents already made from it keep their
        content. This can&apos;t be undone.
      </ConfirmDialog>
    </div>
  );
}

/** DESIGN.md's badge recipe. The neutral tone uses tokens so it holds up in dark mode. */
function Badge({ tone, children }: { tone: "blue" | "neutral"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
        tone === "blue"
          ? "border-blue-200 bg-blue-50 text-blue-700"
          : "border-[var(--border-1)] bg-[var(--surface-1)] text-[var(--text-3)]",
      )}
    >
      {children}
    </span>
  );
}

interface DraftSection extends TemplateSection {
  /** Client-side only: a stable id for drag-and-drop and React keys. Stripped before saving. */
  uid: string;
}

let draftSeq = 0;
const nextDraftUid = () => `section-${++draftSeq}`;

/**
 * Inline editor for a workspace-owned template: rename, describe, add / remove / drag sections.
 * Saves the whole `sections` array in one PATCH. Block `data` is not validated here; a new
 * section takes its registry defaults, which are always the right shape.
 */
function TemplateEditor({
  template,
  sections,
  saving,
  onDirtyChange,
  onCancel,
  onSave,
  onDelete,
}: {
  template: TemplateRecord;
  sections: TemplateSection[];
  saving: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onCancel: () => void;
  onSave: (patch: { name: string; description: string; sections: TemplateSection[] }) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? "");
  const [draft, setDraft] = useState<DraftSection[]>(() =>
    sections.map((s) => ({ uid: nextDraftUid(), key: s.key, title: s.title, data: s.data })),
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const strip = (rows: DraftSection[]): TemplateSection[] =>
    rows.map(({ key, title, data }) => ({ key, title, data }));

  const dirty =
    name !== template.name ||
    description !== (template.description ?? "") ||
    JSON.stringify(strip(draft)) !==
      JSON.stringify(sections.map((s) => ({ key: s.key, title: s.title, data: s.data })));

  useLeaveGuard(dirty);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  function addSection(key: SectionKey) {
    const reg = SECTION_REGISTRY[key];
    if (!reg) return;
    setDraft((prev) => [...prev, { uid: nextDraftUid(), key, title: reg.defaultTitle, data: reg.defaultData }]);
    setPickerOpen(false);
  }

  const canSave = name.trim().length > 0 && draft.length > 0;

  return (
    <div className="border-t border-[var(--border-3)] bg-[var(--surface-1)] px-4 py-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="app-field-label">Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="app-input text-base sm:text-sm"
            maxLength={120}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="app-field-label">Description</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="app-input text-base sm:text-sm"
            maxLength={500}
            placeholder="When to use it"
          />
        </label>
      </div>

      <div className="mt-5">
        <p className="app-field-label">Sections</p>
        {draft.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--text-3)]">A template needs at least one section.</p>
        ) : (
          <div className="mt-2 space-y-1.5">
            <SortableList
              ids={draft.map((s) => s.uid)}
              onReorder={(from, to) => setDraft((prev) => reorder(prev, from, to))}
            >
              {draft.map((section, i) => {
                const reg = SECTION_REGISTRY[section.key as SectionKey];
                const Icon = reg?.icon;
                return (
                  <SortableRow key={section.uid} id={section.uid}>
                    {({ handleProps }) => (
                      <div className="flex items-center gap-2">
                        <DragHandle {...handleProps} />
                        {Icon ? <Icon className="h-4 w-4 shrink-0 text-[var(--text-4)]" /> : null}
                        <input
                          value={section.title ?? ""}
                          onChange={(e) =>
                            setDraft((prev) =>
                              prev.map((s, index) => (index === i ? { ...s, title: e.target.value } : s)),
                            )
                          }
                          placeholder={reg?.defaultTitle ?? "Section title"}
                          aria-label={`Section ${i + 1} title`}
                          className="app-input min-w-0 flex-1 text-base sm:text-sm"
                          maxLength={200}
                        />
                        <Button
                          type="button"
                          variant="tertiary"
                          size="icon-sm"
                          aria-label={`Remove “${section.title || reg?.displayName || "section"}”`}
                          onClick={() => setDraft((prev) => prev.filter((s) => s.uid !== section.uid))}
                        >
                          <TrashIcon className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </SortableRow>
                );
              })}
            </SortableList>
          </div>
        )}

        {pickerOpen ? (
          <SectionPicker onPick={addSection} onClose={() => setPickerOpen(false)} />
        ) : (
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            className="mt-2"
            leadingIcon={<PlusIcon className="h-4 w-4" />}
            onClick={() => setPickerOpen(true)}
          >
            Add a section
          </Button>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="danger"
          size="sm"
          leadingIcon={<TrashIcon className="h-3.5 w-3.5" />}
          onClick={onDelete}
          disabled={saving}
        >
          Delete template
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => onSave({ name: name.trim(), description: description.trim(), sections: strip(draft) })}
            disabled={!canSave || !dirty}
            loading={saving}
          >
            Save changes
          </Button>
        </div>
      </div>
    </div>
  );
}

/** "Add a section": every block in the registry, grouped by category, with a filter. */
function SectionPicker({ onPick, onClose }: { onPick: (key: SectionKey) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const groups = sectionsByCategory(allSectionKeys())
    .map((group) => ({
      ...group,
      keys: needle
        ? group.keys.filter((key) => {
            const reg = SECTION_REGISTRY[key];
            return (
              reg.displayName.toLowerCase().includes(needle) ||
              reg.description.toLowerCase().includes(needle) ||
              group.category.toLowerCase().includes(needle)
            );
          })
        : group.keys,
    }))
    .filter((group) => group.keys.length > 0);

  return (
    <div className="mt-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a block"
            aria-label="Find a block"
            autoFocus
            className="app-input pl-9 text-base sm:text-sm"
          />
        </div>
        <Button type="button" variant="tertiary" size="icon-sm" aria-label="Close" onClick={onClose}>
          <XMarkIcon className="h-4 w-4" />
        </Button>
      </div>
      <div className="mt-3 max-h-[320px] space-y-3 overflow-y-auto pr-1">
        {groups.length === 0 ? (
          <p className="px-2 py-3 text-sm text-[var(--text-3)]">No blocks match &ldquo;{query}&rdquo;.</p>
        ) : (
          groups.map((group) => (
            <div key={group.category}>
              <p className="px-2 text-xs font-medium text-[var(--text-4)]">{group.category}</p>
              <div className="mt-1 grid gap-1 sm:grid-cols-2">
                {group.keys.map((key) => {
                  const reg = SECTION_REGISTRY[key];
                  const Icon = reg.icon;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onPick(key)}
                      className="flex items-start gap-2 rounded-[6px] border border-transparent px-2 py-1.5 text-left transition hover:border-[var(--border-2)] hover:bg-[var(--surface-1)]"
                    >
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium text-[var(--text-1)]">{reg.displayName}</span>
                        <span className="line-clamp-1 text-xs leading-snug text-[var(--text-3)]">{reg.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
