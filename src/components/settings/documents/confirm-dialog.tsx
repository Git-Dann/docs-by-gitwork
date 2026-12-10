"use client";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/**
 * The one "are you sure?" dialog the Settings pages use in place of `window.confirm`: a title,
 * a sentence saying what happens, a quiet way out and an outlined-red way through.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  /** What happens if they go ahead, in a sentence or two. */
  children: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} panelClassName="w-full max-w-md">
      <div className="p-5">
        <div className="text-sm leading-6 text-[var(--text-2)]">{children}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button type="button" variant="danger" size="sm" loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
