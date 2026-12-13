"use client";

// Studio Canvas — the keyboard shortcuts, in one dialog (§335). Opened with "?" or the rail's Keys
// button; the list is SHORTCUTS in tools.ts, so the dialog and the handler can't drift silently.

import { Modal } from "@/components/ui/modal";
import { SHORTCUTS, type Shortcut } from "./tools";

const GROUPS: Shortcut["group"][] = ["Edit", "Arrange", "View"];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" panelClassName="w-full max-w-[520px]">
      <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
        {GROUPS.map((g) => (
          <section key={g}>
            <h3 className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]">{g}</h3>
            <dl className="divide-y divide-[var(--border-2)]">
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <div key={s.keys} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                  <dt className="min-w-0 text-[var(--text-2)]">{s.does}</dt>
                  <dd className="shrink-0 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-1)]">{s.keys}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="text-[11px] text-[var(--text-4)]">On Windows, use Ctrl for ⌘ and Alt for ⌥.</p>
      </div>
    </Modal>
  );
}
