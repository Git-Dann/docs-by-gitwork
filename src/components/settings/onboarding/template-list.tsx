"use client";

/**
 * The list half of Settings → Onboarding and Settings → Launchpad.
 *
 * Both pages are the same operator task (keep a set of master templates that live client
 * records have taken a copy of), so they share one list: a single "New" button in the
 * section header, rows you click to open, and the less common actions (duplicate, make
 * default, archive or delete, restore) in a ⋯ menu per row. Archived ones sit behind an
 * Active / Archived switch, which only appears once there is something archived.
 */

import { useEffect, useState } from "react";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { EllipsisHorizontalIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { SettingsCard } from "@/components/settings/settings-card";
import { cn } from "@/lib/format";

export interface TemplateListItem {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  isArchived: boolean;
  /** One plain line under the name, e.g. "3 steps · 2 links sent". */
  meta: string;
  /** How many live records use it. Above zero, delete archives instead. */
  inUse: number;
}

export const badgeClass =
  "inline-flex shrink-0 items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide";
export const defaultBadgeClass = cn(
  badgeClass,
  "border-[var(--brand-300)] bg-[var(--brand-200)] text-[var(--brand-700)]",
);
const archivedBadgeClass = cn(badgeClass, "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]");

function errorText(err: unknown): string | undefined {
  return err instanceof Error && err.message ? err.message : undefined;
}

export function TemplateList({
  title,
  description,
  noun,
  newLabel,
  items,
  isPending,
  creating,
  onCreate,
  onOpen,
  onDuplicate,
  onMakeDefault,
  onRestore,
  onDelete,
  inUseSentence,
}: {
  title: string;
  description: string;
  /** "form" / "template": used in the menu, the dialogs and the toasts. */
  noun: string;
  newLabel: string;
  items: TemplateListItem[];
  isPending: boolean;
  creating: boolean;
  onCreate: () => Promise<void>;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => Promise<unknown>;
  onMakeDefault: (id: string) => Promise<unknown>;
  onRestore: (id: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<{ deleted: boolean; archived?: boolean }>;
  /** Why it will be archived rather than deleted, e.g. "It has 2 onboarding links". */
  inUseSentence: (item: TemplateListItem) => string;
}) {
  const toast = useToast();
  const [view, setView] = useState<"active" | "archived">("active");
  const [confirm, setConfirm] = useState<TemplateListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const active = items.filter((i) => !i.isArchived);
  const archived = items.filter((i) => i.isArchived);
  const shown = view === "archived" ? archived : active;
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);

  // Restoring the last archived one empties the Archived view; go back to Active.
  useEffect(() => {
    if (view === "archived" && archived.length === 0) setView("active");
  }, [view, archived.length]);

  const run = async (action: () => Promise<unknown>, done: string, failed: string) => {
    try {
      await action();
      toast.success(done);
    } catch (err) {
      toast.error(failed, errorText(err));
    }
  };

  const create = async () => {
    try {
      await onCreate();
    } catch (err) {
      toast.error(`Couldn't create the ${noun}`, errorText(err));
    }
  };

  const confirmDelete = async () => {
    if (!confirm) return;
    setDeleting(true);
    try {
      const result = await onDelete(confirm.id);
      toast.success(result.archived ? `${Noun} archived.` : `${Noun} deleted.`);
      setConfirm(null);
    } catch (err) {
      toast.error(`Couldn't remove the ${noun}`, errorText(err));
    } finally {
      setDeleting(false);
    }
  };

  const willArchive = (confirm?.inUse ?? 0) > 0;

  return (
    <>
      <SettingsCard
        title={title}
        description={description}
        right={
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={creating}
            leadingIcon={<PlusIcon className="h-4 w-4" />}
            onClick={() => void create()}
          >
            {newLabel}
          </Button>
        }
        bodyClassName="space-y-3"
      >
        {archived.length > 0 ? (
          <Segmented
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: "active", label: "Active", count: active.length },
              { value: "archived", label: "Archived", count: archived.length },
            ]}
          />
        ) : null}

        {isPending ? (
          <p className="text-sm text-[var(--text-4)]">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-sm text-[var(--text-4)]">
            {view === "archived" ? `No archived ${noun}s.` : `No ${noun}s yet.`}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-3)] border-b border-[var(--border-3)]">
            {shown.map((item) => (
              <li key={item.id} className="flex items-center gap-2 transition hover:bg-[var(--surface-1)]">
                <button
                  type="button"
                  onClick={() => onOpen(item.id)}
                  className="min-w-0 flex-1 py-3 pl-1 text-left"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[var(--text-1)]">{item.name}</span>
                    {item.isDefault ? <span className={defaultBadgeClass}>Default</span> : null}
                    {item.isArchived ? <span className={archivedBadgeClass}>Archived</span> : null}
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--text-4)]">
                    {item.meta}
                    {item.description ? ` · ${item.description}` : ""}
                  </span>
                </button>
                <Menu>
                  <MenuButton
                    aria-label={`More actions for ${item.name}`}
                    className="app-button app-button-tertiary app-button-icon-sm mr-1 shrink-0"
                  >
                    <EllipsisHorizontalIcon className="h-4 w-4" />
                  </MenuButton>
                  <MenuItems anchor="bottom end" className={`${menuPanel} w-48`}>
                    <MenuItem>
                      <button
                        type="button"
                        className={menuItem}
                        onClick={() => void run(() => onDuplicate(item.id), `${Noun} duplicated.`, `Couldn't duplicate the ${noun}`)}
                      >
                        Duplicate
                      </button>
                    </MenuItem>
                    {item.isArchived ? (
                      <MenuItem>
                        <button
                          type="button"
                          className={menuItem}
                          onClick={() => void run(() => onRestore(item.id), `${Noun} restored.`, `Couldn't restore the ${noun}`)}
                        >
                          Restore
                        </button>
                      </MenuItem>
                    ) : null}
                    {!item.isDefault && !item.isArchived ? (
                      <MenuItem>
                        <button
                          type="button"
                          className={menuItem}
                          onClick={() =>
                            void run(() => onMakeDefault(item.id), `“${item.name}” is now the default.`, `Couldn't make it the default`)
                          }
                        >
                          Make default
                        </button>
                      </MenuItem>
                    ) : null}
                    {!item.isArchived ? (
                      <MenuItem>
                        <button
                          type="button"
                          className={cn(menuItem, "text-[var(--danger-500)]")}
                          onClick={() => setConfirm(item)}
                        >
                          {item.inUse > 0 ? "Archive…" : "Delete…"}
                        </button>
                      </MenuItem>
                    ) : null}
                  </MenuItems>
                </Menu>
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={
          confirm?.isDefault
            ? `This is the default ${noun}`
            : willArchive
              ? `Archive “${confirm?.name ?? ""}”?`
              : `Delete “${confirm?.name ?? ""}”?`
        }
        panelClassName="w-full max-w-md"
      >
        <div className="p-5">
          {confirm?.isDefault ? (
            <>
              <p className="text-sm text-[var(--text-2)]">
                Make another {noun} the default first, then you can remove this one.
              </p>
              <div className="mt-5 flex justify-end">
                <Button type="button" variant="primary" onClick={() => setConfirm(null)}>
                  OK
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-[var(--text-2)]">
                {willArchive && confirm
                  ? `${inUseSentence(confirm)}, so it will be hidden rather than deleted. You can restore it from Archived.`
                  : "This can't be undone."}
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button type="button" variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
                  {willArchive ? "Archive" : "Delete"}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
