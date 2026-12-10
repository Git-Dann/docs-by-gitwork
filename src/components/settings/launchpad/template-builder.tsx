"use client";

/**
 * Launchpad template builder — the operator edits modules and requirements here.
 *
 * Two conventions from DESIGN.md that this screen has to honour, both of which are
 * about the narrow column it renders in:
 *   · **Fields stack, they are never crammed horizontally.** Rows holding a select or
 *     a text input go label-above-control, full width.
 *   · **Container queries, not viewport breakpoints**, for the field grids — a
 *     `sm:grid-cols-2` here keys off the WINDOW, not off the panel, so it would put
 *     two fields side by side in a 340px column on a wide screen.
 *
 * Edits are held locally and saved explicitly. An autosave-per-keystroke on a master
 * template is the wrong trade: this is the document every future client kit is minted
 * from, so a half-typed label should not be what a new kit freezes. The Save sits in a
 * bar stuck to the bottom of the page while there are unsaved edits, and leaving with
 * unsaved edits asks first.
 *
 * Rows match the Onboarding builder: collapsed until clicked, titled with the label, and
 * reordered by a drag handle (dnd-kit, so the keyboard can reorder them too).
 */

import { useEffect, useMemo, useRef, useState } from "react";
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
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  ArrowLeftIcon,
  Bars2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { SettingsCard } from "@/components/settings/settings-card";
import { OptionsEditor } from "@/components/settings/onboarding/options-editor";
import { defaultBadgeClass } from "@/components/settings/onboarding/template-list";
import { useToast } from "@/components/ui/toast";
import { useLaunchpadTemplate, useUpdateLaunchpadTemplate } from "@/hooks/use-launchpad";
import { LAUNCHPAD_FIELD_TYPE_REGISTRY } from "@/lib/launchpad/field-types";
import { allFields } from "@/lib/launchpad/structure";
import { cn } from "@/lib/format";
import type {
  LaunchpadDocKey,
  LaunchpadFieldDef,
  LaunchpadFieldType,
  LaunchpadModule,
  LaunchpadStructure,
} from "@/types/launchpad";

/** Types offered in the Add field menu, in the order an operator reaches for them. */
const PALETTE: LaunchpadFieldType[] = [
  "checklist_item",
  "link",
  "short_text",
  "long_text",
  "email",
  "url",
  "select",
  "checkbox",
  "legal_doc",
  "static",
];

const DOC_OPTIONS: { value: LaunchpadDocKey; label: string }[] = [
  { value: "cookie", label: "Cookie policy" },
  { value: "terms", label: "Terms" },
  { value: "privacy", label: "Privacy policy" },
];

/** A structure-unique id. The id is the answer key AND the `LaunchpadItem.itemId`, so
 *  a collision would make two requirements share one status row. */
function freshId(structure: LaunchpadStructure, base: string): string {
  const taken = new Set(allFields(structure).map((f) => f.id));
  let candidate = base;
  for (let i = 2; taken.has(candidate); i += 1) candidate = `${base}_${i}`;
  return candidate;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function LaunchpadTemplateBuilder({
  templateId,
  focusName = false,
  onBack,
}: {
  templateId: string;
  /** A brand-new template: put the caret in its name so "Untitled Launchpad" gets replaced. */
  focusName?: boolean;
  onBack: () => void;
}) {
  const { data, isPending } = useLaunchpadTemplate(templateId);
  const update = useUpdateLaunchpadTemplate();
  const toast = useToast();

  const [structure, setStructure] = useState<LaunchpadStructure | null>(null);
  const [name, setName] = useState("");
  const [openModule, setOpenModule] = useState<string | null>(null);
  const [openField, setOpenField] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const loadedRef = useRef<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  /** Always the latest structure, for undo handlers that run after a later render. */
  const structureRef = useRef<LaunchpadStructure | null>(null);

  const template = data?.template;

  // Load once per template. A refetch after Save must not collapse the open module or
  // overwrite edits made while it was in flight.
  useEffect(() => {
    if (!template || loadedRef.current === template.id) return;
    loadedRef.current = template.id;
    structureRef.current = template.structure;
    setStructure(template.structure);
    setName(template.name);
    setOpenModule(template.structure.modules[0]?.id ?? null);
    setDirty(false);
  }, [template]);

  useEffect(() => {
    if (focusName && structure && nameRef.current && document.activeElement !== nameRef.current) {
      nameRef.current.focus();
      nameRef.current.select();
    }
    // Only when the template first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusName, structure === null]);

  // Closing the tab or reloading with unsaved edits: the browser's own "Leave site?" prompt.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const itemCount = useMemo(
    () =>
      structure ? allFields(structure).filter((f) => f.type === "checklist_item").length : 0,
    [structure],
  );

  const edit = (next: LaunchpadStructure) => {
    structureRef.current = next;
    setStructure(next);
    setDirty(true);
  };

  const mapModules = (fn: (m: LaunchpadModule) => LaunchpadModule) => {
    if (!structure) return;
    edit({ modules: structure.modules.map(fn) });
  };

  const patchModule = (moduleId: string, patch: Partial<LaunchpadModule>) =>
    mapModules((m) => (m.id === moduleId ? { ...m, ...patch } : m));

  const patchField = (moduleId: string, fieldId: string, patch: Partial<LaunchpadFieldDef>) =>
    mapModules((m) =>
      m.id === moduleId
        ? { ...m, fields: m.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)) }
        : m,
    );

  const addField = (moduleId: string, type: LaunchpadFieldType) => {
    if (!structure) return;
    const base = LAUNCHPAD_FIELD_TYPE_REGISTRY[type].makeDefault();
    const id = freshId(structure, type === "checklist_item" ? "requirement" : type);
    mapModules((m) => (m.id === moduleId ? { ...m, fields: [...m.fields, { ...base, id }] } : m));
    setOpenField(id);
  };

  const removeField = (moduleId: string, fieldId: string) => {
    const target = structure?.modules.find((m) => m.id === moduleId);
    const index = target?.fields.findIndex((f) => f.id === fieldId) ?? -1;
    const removed = target?.fields[index];
    if (!removed) return;
    mapModules((m) => (m.id === moduleId ? { ...m, fields: m.fields.filter((f) => f.id !== fieldId) } : m));
    toast.undo(`Removed “${removed.label || LAUNCHPAD_FIELD_TYPE_REGISTRY[removed.type].displayName}”`, () => {
      const current = structureRef.current;
      if (!current) return;
      edit({
        modules: current.modules.map((m) => {
          if (m.id !== moduleId || m.fields.some((f) => f.id === removed.id)) return m;
          const fields = [...m.fields];
          fields.splice(Math.min(index, fields.length), 0, removed);
          return { ...m, fields };
        }),
      });
    });
  };

  const addModule = () => {
    if (!structure) return;
    const taken = new Set(structure.modules.map((m) => m.id));
    let id = "module";
    for (let i = 2; taken.has(id); i += 1) id = `module_${i}`;
    edit({ modules: [...structure.modules, { id, title: "New module", blurb: "", fields: [] }] });
    setOpenModule(id);
  };

  const removeModule = (moduleId: string) => {
    if (!structure) return;
    // Named `target`, not `module` — `no-assign-module-variable` forbids assigning to
    // `module` because it shadows the CommonJS binding Next relies on.
    const index = structure.modules.findIndex((m) => m.id === moduleId);
    const target = structure.modules[index];
    if (!target) return;
    edit({ modules: structure.modules.filter((m) => m.id !== moduleId) });
    toast.undo(`Removed “${target.title || "module"}”`, () => {
      const current = structureRef.current;
      if (!current || current.modules.some((m) => m.id === target.id)) return;
      const modules = [...current.modules];
      modules.splice(Math.min(index, modules.length), 0, target);
      edit({ modules });
    });
  };

  const onModulesDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!structure || !over || active.id === over.id) return;
    const from = structure.modules.findIndex((m) => m.id === active.id);
    const to = structure.modules.findIndex((m) => m.id === over.id);
    if (from < 0 || to < 0) return;
    edit({ modules: arrayMove(structure.modules, from, to) });
  };

  const onFieldsDragEnd = (moduleId: string) => (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    mapModules((m) => {
      if (m.id !== moduleId) return m;
      const from = m.fields.findIndex((f) => f.id === active.id);
      const to = m.fields.findIndex((f) => f.id === over.id);
      if (from < 0 || to < 0) return m;
      return { ...m, fields: arrayMove(m.fields, from, to) };
    });
  };

  const save = async (): Promise<boolean> => {
    if (!structure) return false;
    try {
      await update.mutateAsync({ id: templateId, name: name.trim() || "Untitled Launchpad", structure });
      setDirty(false);
      toast.success("Template saved.");
      return true;
    } catch (err) {
      toast.error("Couldn't save the template", err instanceof Error ? err.message : undefined);
      return false;
    }
  };

  const discard = () => {
    if (!template || !structure) return;
    const snapshot = { structure, name };
    structureRef.current = template.structure;
    setStructure(template.structure);
    setName(template.name);
    setDirty(false);
    toast.undo("Changes discarded", () => {
      structureRef.current = snapshot.structure;
      setStructure(snapshot.structure);
      setName(snapshot.name);
      setDirty(true);
    });
  };

  const back = () => {
    if (dirty) setLeaving(true);
    else onBack();
  };

  if (isPending || !structure || !template) {
    return <p className="text-sm text-[var(--text-4)]">Loading template…</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          leadingIcon={<ArrowLeftIcon className="h-3.5 w-3.5" />}
          onClick={back}
        >
          All templates
        </Button>
        {template.isDefault ? <span className={defaultBadgeClass}>Default</span> : null}
      </div>

      <SettingsCard title="Template" bodyClassName="space-y-2">
        {/* Stacked, not crammed — DESIGN.md's rail rule. */}
        <label className="block">
          <span className="app-field-label">Name</span>
          <input
            ref={nameRef}
            className="app-input mt-1 text-base sm:text-sm"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        <p className="text-xs text-[var(--text-4)]">
          {plural(structure.modules.length, "module")} · {plural(itemCount, "requirement")}
          {template.kitCount > 0
            ? ` · used by ${plural(template.kitCount, "client")}. Each keeps its own copy, so changes here only reach clients you assign it to next.`
            : null}
        </p>
      </SettingsCard>

      <SettingsCard
        title="Modules"
        right={
          <Button
            type="button"
            variant="secondary"
            size="xs"
            leadingIcon={<PlusIcon className="h-3.5 w-3.5" />}
            onClick={addModule}
          >
            Module
          </Button>
        }
        bodyClassName="space-y-2"
      >
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onModulesDragEnd}>
          <SortableContext items={structure.modules.map((m) => m.id)} strategy={verticalListSortingStrategy}>
            {structure.modules.map((module) => (
              <SortableModule
                key={module.id}
                module={module}
                open={openModule === module.id}
                onToggle={() => setOpenModule(openModule === module.id ? null : module.id)}
                onRemove={() => removeModule(module.id)}
              >
                <label className="block">
                  <span className="app-field-label">Module title</span>
                  <input
                    className="app-input mt-1 text-base sm:text-sm"
                    value={module.title}
                    onChange={(e) => patchModule(module.id, { title: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="app-field-label">Intro line</span>
                  <textarea
                    className="app-textarea mt-1 text-base sm:text-sm"
                    rows={2}
                    value={module.blurb ?? ""}
                    onChange={(e) => patchModule(module.id, { blurb: e.target.value })}
                  />
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    className="app-checkbox"
                    checked={Boolean(module.alwaysOn)}
                    onChange={(e) => patchModule(module.id, { alwaysOn: e.target.checked })}
                  />
                  <span className="text-sm text-[var(--text-2)]">Always on (can&apos;t be switched off for a client)</span>
                </label>

                <div className="space-y-1.5">
                  <span className="app-field-label">Fields</span>
                  <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onFieldsDragEnd(module.id)}>
                    <SortableContext items={module.fields.map((f) => f.id)} strategy={verticalListSortingStrategy}>
                      {module.fields.map((field) => (
                        <SortableFieldRow
                          key={field.id}
                          field={field}
                          open={openField === field.id}
                          onToggle={() => setOpenField(openField === field.id ? null : field.id)}
                          onPatch={(patch) => patchField(module.id, field.id, patch)}
                          onRemove={() => removeField(module.id, field.id)}
                        />
                      ))}
                    </SortableContext>
                  </DndContext>
                  {module.fields.length === 0 ? (
                    <p className="rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-4 text-center text-xs text-[var(--text-4)]">
                      No fields yet.
                    </p>
                  ) : null}
                  <AddFieldMenu onPick={(type) => addField(module.id, type)} />
                </div>
              </SortableModule>
            ))}
          </SortableContext>
        </DndContext>
        {structure.modules.length === 0 ? (
          <p className="py-6 text-center text-sm text-[var(--text-4)]">No modules yet.</p>
        ) : null}
      </SettingsCard>

      {dirty ? (
        // Stuck to the bottom of the scrolling <main>, which already stops above the Desk dock.
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-2)] bg-[var(--surface-canvas)] py-3">
          <span className="inline-flex items-center gap-2 text-sm text-[var(--text-2)]">
            <span className="widget-status-dot widget-status-dot--warning" />
            Unsaved changes
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={discard} disabled={update.isPending}>
              Discard
            </Button>
            <Button type="button" variant="primary" size="sm" loading={update.isPending} onClick={() => void save()}>
              Save template
            </Button>
          </div>
        </div>
      ) : null}

      <Modal open={leaving} onClose={() => setLeaving(false)} title="Leave without saving?" panelClassName="w-full max-w-md">
        <div className="p-5">
          <p className="text-sm text-[var(--text-2)]">This template has changes you haven&apos;t saved.</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLeaving(false)}>
              Keep editing
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                setLeaving(false);
                setDirty(false);
                onBack();
              }}
            >
              Discard changes
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={update.isPending}
              onClick={async () => {
                if (await save()) {
                  setLeaving(false);
                  onBack();
                }
              }}
            >
              Save and leave
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function SortableModule({
  module,
  open,
  onToggle,
  onRemove,
  children,
}: {
  module: LaunchpadModule;
  open: boolean;
  onToggle: () => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: module.id });
  const title = module.title || "Untitled module";
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]", isDragging && "relative z-10 opacity-60")}
    >
      <div className="flex items-center gap-1.5 px-2 py-2">
        <button
          type="button"
          className="cursor-grab text-[var(--text-4)] hover:text-[var(--text-2)] active:cursor-grabbing"
          {...attributes}
          {...listeners}
          aria-label={`Drag to reorder ${title}`}
        >
          <Bars2Icon className="h-4 w-4" />
        </button>
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {open ? (
            <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
          ) : (
            <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
          )}
          <span className="min-w-0 truncate text-sm font-medium text-[var(--text-1)]">{title}</span>
          <span className="shrink-0 text-xs text-[var(--text-4)]">
            {plural(module.fields.length, "field")}
            {module.alwaysOn ? " · always on" : ""}
          </span>
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="text-[var(--text-4)] opacity-60 transition hover:text-[var(--danger-500)] hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Remove ${title}`}
        >
          <TrashIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      {open ? <div className="space-y-4 border-t border-[var(--border-3)] p-3">{children}</div> : null}
    </div>
  );
}

function SortableFieldRow({
  field,
  open,
  onToggle,
  onPatch,
  onRemove,
}: {
  field: LaunchpadFieldDef;
  open: boolean;
  onToggle: () => void;
  onPatch: (patch: Partial<LaunchpadFieldDef>) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: field.id });
  const meta = LAUNCHPAD_FIELD_TYPE_REGISTRY[field.type];
  const title = field.label || meta.displayName;

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)]", isDragging && "relative z-10 opacity-60")}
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
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {open ? (
            <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
          ) : (
            <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-2)]">{title}</span>
          <span className="shrink-0 rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-1)] px-1.5 py-0.5 text-[11px] text-[var(--text-4)]">
            {meta.displayName}
          </span>
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="text-[var(--text-4)] opacity-60 transition hover:text-[var(--danger-500)] hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Remove ${title}`}
        >
          <TrashIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      {open ? (
        // Fields stack full-width below the header.
        <div className="space-y-3 border-t border-[var(--border-3)] px-3 py-3">
          <label className="block">
            <span className="app-field-label">{field.type === "static" ? "Heading (optional)" : "Label"}</span>
            <input
              className="app-input mt-1 text-base sm:text-sm"
              value={field.label}
              onChange={(e) => onPatch({ label: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="app-field-label">Why we need it / how to get it</span>
            <textarea
              className="app-textarea mt-1 text-base sm:text-sm"
              rows={2}
              value={field.helper ?? ""}
              placeholder="The one line that stops the client having to guess."
              onChange={(e) => onPatch({ helper: e.target.value })}
            />
          </label>

          {field.type === "checklist_item" ? (
            <label className="flex items-center gap-2.5">
              <input
                type="checkbox"
                className="app-checkbox"
                checked={field.ownedByClient ?? false}
                onChange={(e) => onPatch({ ownedByClient: e.target.checked })}
              />
              <span className="text-sm text-[var(--text-2)]">The client owns this account or asset</span>
            </label>
          ) : null}

          {field.type === "legal_doc" ? (
            <div className="space-y-1.5">
              <span className="app-field-label">Which document</span>
              <Segmented<LaunchpadDocKey | "">
                label="Which document"
                className="flex-wrap"
                value={field.docKey ?? ""}
                onChange={(docKey) => onPatch({ docKey: docKey || undefined })}
                options={DOC_OPTIONS}
              />
            </div>
          ) : null}

          {meta.supportsOptions ? (
            <OptionsEditor options={field.options ?? []} onChange={(options) => onPatch({ options })} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One "Add field" button with the field types in a menu (it was ten buttons in a row). */
function AddFieldMenu({ onPick }: { onPick: (type: LaunchpadFieldType) => void }) {
  return (
    <Menu>
      <MenuButton className="flex w-full items-center gap-2 rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-2 text-xs font-medium text-[var(--text-3)] transition hover:border-[var(--brand-300)] hover:text-[var(--brand-700)]">
        <PlusIcon className="h-4 w-4" />
        Add field
      </MenuButton>
      <MenuItems anchor="bottom start" className={`${menuPanel} max-h-[60vh] w-72 overflow-y-auto`}>
        {PALETTE.map((type) => {
          const meta = LAUNCHPAD_FIELD_TYPE_REGISTRY[type];
          return (
            <MenuItem key={type}>
              <button type="button" className={cn(menuItem, "flex-col items-start")} onClick={() => onPick(type)}>
                <span className="text-[13px] text-[var(--text-1)]">{meta.displayName}</span>
                <span className="text-xs leading-4 text-[var(--text-4)]">{meta.description}</span>
              </button>
            </MenuItem>
          );
        })}
      </MenuItems>
    </Menu>
  );
}
