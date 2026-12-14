/**
 * Accessible modal dialog primitive (Phase 2b-ii).
 *
 * The shared shell for every dialog in the app: backdrop, centered panel, and the a11y the
 * hand-rolled modals were missing — `role="dialog"` + `aria-modal`, **Escape to close**, a
 * **focus trap** (Tab/Shift+Tab cycle within the panel), **focus restore** to the trigger on
 * close, body scroll-lock, and backdrop-click to dismiss.
 *
 * Renders nothing when `open` is false. Pass your own header/body/footer as children (or use the
 * optional `title` to get the standard widget-header with a close button).
 */

"use client";

import { useEffect, useRef } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  children,
  panelClassName,
  labelledById,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  /** Width/extra classes for the panel. Defaults to a medium dialog. */
  panelClassName?: string;
  /** Point aria-labelledby at your own heading when not using `title`. */
  labelledById?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Most callers pass an inline/non-memoized `onClose` (a plain function declared in the parent's
  // body), which gets a new identity on every render of that parent — including every keystroke
  // inside the modal, since typing updates state in the same component that owns `onClose`. If the
  // effect below depended on `onClose` directly, that meant it reran on every keystroke and re-ran
  // its "focus the first focusable element" line too, yanking the caret out of whatever field the
  // user was actually typing into and back onto the panel's first input. A ref keeps the effect
  // keyed on `open` alone while `onKeyDown` still calls whatever `onClose` currently is.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current =
      (document.activeElement as HTMLElement | null) ?? null;

    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // A field that uses Escape itself (clearing a search, closing a list) stops it with
        // `nativeEvent.stopImmediatePropagation()`, as suggest-input does, so it never gets here.
        // `defaultPrevented` is NOT a signal (§344): Press's editor prevents every Escape on
        // `document`, so honouring it left every dialog over Press unable to close by Escape.
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && panel) {
        const items = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE),
        );
        if (items.length === 0) return;
        const firstEl = items[0];
        const lastEl = items[items.length - 1];
        if (event.shiftKey && document.activeElement === firstEl) {
          event.preventDefault();
          lastEl.focus();
        } else if (!event.shiftKey && document.activeElement === lastEl) {
          event.preventDefault();
          firstEl.focus();
        }
      }
    }

    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      restoreFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    // `m-0` is load-bearing. A dialog is often rendered inside a `space-y-*` list, and Tailwind
    // v4's space-y puts a margin on every child but the last — including this fixed layer, which
    // then stopped 24px short of the bottom of the window and left the On Your Desk bar undimmed
    // (Backstage leave form, Nov 2026). space-y's selector has zero specificity, so this wins.
    <div className="fixed inset-0 z-50 m-0">
      {/* Backdrop + centering layer in one element so taps on the dimmed area dismiss.
          (A separate absolute backdrop underneath a transparent flex layer never received
          the tap — the flex layer sat on top and swallowed it.) Only a click on the layer
          itself closes; clicks inside the panel bubble up but are ignored via the target check. */}
      <div
        className="app-dialog-backdrop absolute inset-0 flex items-start justify-center p-4 sm:items-center"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? "modal-title" : labelledById}
          tabIndex={-1}
          className={`app-dialog-panel relative mt-10 overflow-hidden outline-none sm:mt-0 ${panelClassName ?? "w-full max-w-xl"}`}
        >
          {title ? (
            <div className="widget-header shrink-0">
              <span id="modal-title" className="widget-header-label">
                {title}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="text-[var(--text-4)] transition hover:text-[var(--text-1)]"
                aria-label="Close"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}
