"use client";

// Studio Canvas — the template gallery. Built-in starting points plus the templates the user has
// saved for the selected client (templates-store.ts), which are kept in Foundry and shared with the
// team (§292). Picking a built-in seeds it from the live
// brand; picking a saved one drops that exact canvas in. Save the current canvas from the field up
// top. Previews are live mini-renders (template-preview.tsx), so nothing is rasterised or stored.

import { TrashIcon } from "@heroicons/react/24/outline";
import { useMemo, useState } from "react";
import { Modal } from "../../ui/modal";
import { useToast } from "../../ui/toast";
import { IconBtn, btnPrimary } from "../studio-ui";
import type { StudioBrand } from "../brand";
import { CANVAS_TEMPLATES } from "./model";
import { buildDoc } from "./build";
import { TemplatePreview } from "./template-preview";
import { useSavedTemplates } from "./templates-store";
import type { CanvasApi } from "./use-canvas";

export function TemplateGallery({ open, onClose, api, brand, clientKey }: { open: boolean; onClose: () => void; api: CanvasApi; brand: StudioBrand; clientKey: string }) {
  const saved = useSavedTemplates(clientKey, open);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const [name, setName] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const clientLabel = brand.source === "client" ? brand.name : "Gitwork";

  // Built-in previews, seeded from the live brand at the current artboard size.
  const builtIns = useMemo(
    () => CANVAS_TEMPLATES.map((t) => ({ t, doc: buildDoc(t.id, api.doc.sizeId, brand) })),
    [brand, api.doc.sizeId],
  );

  const doSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await saved.save(name, api.doc);
      toast.success("Template saved", `Saved to ${clientLabel} in Foundry`);
      setName("");
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 1600);
    } catch (e) {
      toast.error("Couldn't save template", e instanceof Error ? e.message : "Try again in a moment.");
    } finally {
      setSaving(false);
    }
  };
  const commitRename = () => {
    if (renamingId) {
      saved.rename(renamingId, draft).catch((e: unknown) =>
        toast.error("Couldn't rename template", e instanceof Error ? e.message : "Try again in a moment."),
      );
    }
    setRenamingId(null);
  };
  const doRemove = (id: string) => {
    saved.remove(id).catch((e: unknown) =>
      toast.error("Couldn't delete template", e instanceof Error ? e.message : "Try again in a moment."),
    );
  };

  return (
    <Modal open={open} onClose={onClose} title="Templates" panelClassName="w-[min(920px,94vw)]">
      <div className="max-h-[74vh] space-y-6 overflow-y-auto p-5">
        {/* save the current canvas */}
        <div className="flex flex-wrap items-end gap-2 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3">
          <div className="min-w-[220px] flex-1">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-3)]">Save this canvas as a template</span>
            <input
              className="app-input w-full"
              placeholder="Template name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void doSave();
              }}
            />
          </div>
          <button type="button" className={btnPrimary} disabled={saving} onClick={() => void doSave()}>
            {saving ? "Saving…" : justSaved ? "Saved ✓" : `Save for ${clientLabel}`}
          </button>
        </div>

        {/* saved for this client */}
        <section>
          <h3 className="mb-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-3)]">Saved for {clientLabel}</h3>
          {saved.items.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {saved.items.map((tpl) => {
                const renaming = renamingId === tpl.id;
                return (
                  <div key={tpl.id} className="overflow-hidden rounded-[10px] border border-[var(--border-2)] transition hover:border-[var(--border-1)]">
                    <button
                      type="button"
                      onClick={() => {
                        api.loadDoc(tpl.doc);
                        onClose();
                      }}
                      className="block w-full"
                      title="Use this template"
                    >
                      <TemplatePreview doc={tpl.doc} />
                    </button>
                    <div className="flex items-center gap-1 px-2.5 py-2">
                      {renaming ? (
                        <input
                          autoFocus
                          className="app-input app-input-compact min-w-0 flex-1 py-0.5 text-[12px]"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename();
                            else if (e.key === "Escape") setRenamingId(null);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            api.loadDoc(tpl.doc);
                            onClose();
                          }}
                          onDoubleClick={() => {
                            setRenamingId(tpl.id);
                            setDraft(tpl.name);
                          }}
                          title="Double-click to rename"
                          className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-[var(--text-1)]"
                        >
                          {tpl.name}
                        </button>
                      )}
                      <IconBtn onClick={() => doRemove(tpl.id)} aria="Delete template">
                        <TrashIcon className="h-3.5 w-3.5 text-[var(--danger-500)]" />
                      </IconBtn>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : saved.loading ? (
            <p className="text-[12px] text-[var(--text-4)]">Loading saved templates…</p>
          ) : saved.error ? (
            <p className="text-[12px] text-[var(--danger-500)]">Couldn&apos;t load saved templates: {saved.error}</p>
          ) : (
            <p className="text-[12px] text-[var(--text-4)]">
              No saved templates yet. Design a canvas, then save it above. It&apos;s kept in Foundry for {clientLabel}, so everyone on the team who uses Studio can open it.
            </p>
          )}
        </section>

        {/* built-in starting points */}
        <section>
          <h3 className="mb-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-3)]">Start from…</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {builtIns.map(({ t, doc }) => (
              <div key={t.id} className="overflow-hidden rounded-[10px] border border-[var(--border-2)] transition hover:border-[var(--border-1)]">
                <button
                  type="button"
                  onClick={() => {
                    api.loadTemplate(t.id);
                    onClose();
                  }}
                  className="block w-full"
                  title={t.hint}
                >
                  <TemplatePreview doc={doc} />
                </button>
                <div className="px-2.5 py-2">
                  <p className="truncate text-[12px] font-medium text-[var(--text-1)]">{t.label}</p>
                  <p className="truncate text-[11px] text-[var(--text-4)]">{t.hint}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  );
}
