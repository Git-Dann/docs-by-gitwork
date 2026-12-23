"use client";

/**
 * A dialog from the Integrations card. The card also sits inside the Edit client dialog (§394), so
 * this one is drawn over it: in its own layer, and with Escape closing this dialog and not the one
 * underneath (the shared Modal listens on the document, so both would hear it).
 */

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Modal } from "@/components/ui/modal";

export function IntegrationDialog({ title, onClose, panelClassName, children }: { title: string; onClose: () => void; panelClassName: string; children: React.ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return createPortal(
    <Modal open onClose={onClose} title={title} panelClassName={panelClassName}>
      {children}
    </Modal>,
    document.body,
  );
}
