"use client";

// Studio — saved App Screenshots and App Icons designs, kept in Foundry (§296). The same store as
// Canvas templates (studio-templates.ts), one `kind` per mode, filed under the selected client (or
// Gitwork's own brand) and shared with everyone who uses Studio. Save the current settings under a
// name ("v2.3 launch"), open one to carry on, rename it by double-clicking, delete it.

import { FolderOpenIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { Modal } from "../ui/modal";
import { useToast } from "../ui/toast";
import { IconBtn, btnPrimary, btnSecondary } from "./studio-ui";
import { useSavedTemplates, type StudioKind } from "./canvas/templates-store";

const NOUN: Record<Exclude<StudioKind, "canvas">, string> = { screenshots: "screenshot set", icons: "icon set" };

export function SavedDesignsButton<D>({
  kind,
  clientKey,
  clientLabel,
  current,
  onOpen,
}: {
  kind: Exclude<StudioKind, "canvas">;
  clientKey: string;
  clientLabel: string;
  current: D;
  /** Load a saved design; the mode merges it over its defaults. */
  onOpen: (doc: D) => void;
}) {
  const [open, setOpen] = useState(false);
  const saved = useSavedTemplates<D>(clientKey, open, kind);
  const toast = useToast();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const noun = NOUN[kind];

  const doSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await saved.save(name, current);
      toast.success(`${noun[0].toUpperCase()}${noun.slice(1)} saved`, `Saved to ${clientLabel} in Foundry`);
      setName("");
    } catch (e) {
      toast.error(`Couldn't save the ${noun}`, e instanceof Error ? e.message : "Try again in a moment.");
    } finally {
      setSaving(false);
    }
  };
  const commitRename = () => {
    if (renamingId) {
      saved.rename(renamingId, draft).catch((e: unknown) => toast.error("Couldn't rename it", e instanceof Error ? e.message : "Try again in a moment."));
    }
    setRenamingId(null);
  };

  return (
    <>
      <button type="button" className={btnSecondary} onClick={() => setOpen(true)} title={`Saved ${noun}s for ${clientLabel}`}>
        <FolderOpenIcon className="h-4 w-4" /> Saved
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Saved ${noun}s`} panelClassName="w-[min(560px,94vw)]">
        <div className="max-h-[70vh] space-y-5 overflow-y-auto p-5">
          <div className="flex flex-wrap items-end gap-2 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3">
            <label className="min-w-[200px] flex-1">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-3)]">Save what&apos;s open now</span>
              <input
                className="app-input w-full"
                placeholder="Name, e.g. v2.3 launch"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void doSave();
                }}
              />
            </label>
            <button type="button" className={btnPrimary} disabled={saving} onClick={() => void doSave()}>
              {saving ? "Saving…" : `Save for ${clientLabel}`}
            </button>
          </div>

          <section>
            <h3 className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-3)]">Saved for {clientLabel}</h3>
            {saved.items.length ? (
              <ul className="divide-y divide-[var(--border-2)] rounded-[10px] border border-[var(--border-2)]">
                {saved.items.map((d) => (
                  <li key={d.id} className="flex items-center gap-2 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      {renamingId === d.id ? (
                        <input
                          autoFocus
                          className="app-input app-input-compact w-full py-0.5 text-[13px]"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename();
                            else if (e.key === "Escape") setRenamingId(null);
                          }}
                        />
                      ) : (
                        <p
                          className="truncate text-[13px] font-medium text-[var(--text-1)]"
                          title="Double-click to rename"
                          onDoubleClick={() => {
                            setRenamingId(d.id);
                            setDraft(d.name);
                          }}
                        >
                          {d.name}
                        </p>
                      )}
                      <p className="truncate text-[11px] text-[var(--text-4)]">
                        {d.createdByName ? `${d.createdByName} · ` : ""}
                        {new Date(d.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={btnSecondary}
                      onClick={() => {
                        onOpen(d.doc);
                        setOpen(false);
                        toast.success(`Opened “${d.name}”`);
                      }}
                    >
                      Open
                    </button>
                    <IconBtn
                      onClick={() => saved.remove(d.id).catch((e: unknown) => toast.error("Couldn't delete it", e instanceof Error ? e.message : "Try again in a moment."))}
                      aria={`Delete ${d.name}`}
                    >
                      <TrashIcon className="h-4 w-4 text-[var(--danger-500)]" />
                    </IconBtn>
                  </li>
                ))}
              </ul>
            ) : saved.loading ? (
              <p className="text-[12px] text-[var(--text-4)]">Loading…</p>
            ) : saved.error ? (
              <p className="text-[12px] text-[var(--danger-500)]">Couldn&apos;t load them: {saved.error}</p>
            ) : (
              <p className="text-[12px] text-[var(--text-4)]">
                Nothing saved yet. Save this {noun} above: it&apos;s kept in Foundry for {clientLabel}, so anyone on the team who uses Studio can open it.
              </p>
            )}
          </section>
        </div>
      </Modal>
    </>
  );
}
