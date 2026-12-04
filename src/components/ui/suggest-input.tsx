"use client";

/**
 * A text input that suggests values as you type, and still takes one it hasn't seen (§217).
 *
 * It replaces `<input list>` + `<datalist>`, which on macOS opens the browser's own picker: a
 * black panel as tall as the window, drawn over the dialog's labels, that can't be styled. Dan
 * hit it on the Plan's Add card (the Area field, Dec 2026). This is the house popover instead.
 *
 * The list is portalled to <body> and fixed to the input, so a dialog's `overflow: hidden` or a
 * scrolling rail can't clip it (see `menuPanel`'s note). The shared Modal closes only on a click
 * on its own backdrop, so picking from a list outside its panel doesn't close it.
 *
 * Keys: ↓/↑ move through the list, Enter takes the highlighted one (or, with none, is left to the
 * caller: a cell commits, a form submits), Escape closes the list first and only then reaches the
 * caller. Picking with the mouse doesn't blur the input.
 */

import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { cn } from "@/lib/format";

/** At most this many are drawn; the rest are reached by typing. */
const SHOWN_MAX = 50;

/**
 * Which suggestions to show for what's typed: all of them before anything is typed, else the ones
 * containing it (any case), with what's typed exactly left out. Pure, for tests.
 */
export function matchSuggestions(suggestions: readonly string[], query: string, typed: boolean): string[] {
  const seen = new Set<string>();
  const unique = suggestions.filter((s) => s.trim() && !seen.has(s) && seen.add(s));
  if (!typed) return unique.slice(0, SHOWN_MAX);
  const q = query.trim().toLowerCase();
  if (!q) return unique.slice(0, SHOWN_MAX);
  return unique.filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q).slice(0, SHOWN_MAX);
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "list"> & {
  value: string;
  onValueChange: (value: string) => void;
  suggestions: readonly string[];
  /** A suggestion was picked (click or Enter). Defaults to `onValueChange`. */
  onPick?: (value: string) => void;
};

export const SuggestInput = forwardRef<HTMLInputElement, Props>(function SuggestInput(
  { value, onValueChange, suggestions, onPick, onKeyDown, onFocus, onBlur, className, ...rest },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const shown = matchSuggestions(suggestions, value, typed);
  const visible = open && shown.length > 0;

  // An editor that mounts focused (a Table cell, the card rail) opens its list straight away.
  useEffect(() => {
    if (inputRef.current && document.activeElement === inputRef.current) setOpen(true);
  }, []);

  const pick = (s: string) => {
    setOpen(false);
    setActive(-1);
    (onPick ?? onValueChange)(s);
  };

  return (
    <>
      <input
        {...rest}
        ref={inputRef}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className={className}
        value={value}
        onChange={(e) => {
          setTyped(true);
          setOpen(true);
          setActive(-1);
          onValueChange(e.target.value);
        }}
        onFocus={(e) => {
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (visible && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            const last = shown.length - 1;
            setActive((i) => (e.key === "ArrowDown" ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1));
            return;
          }
          if (!visible && e.key === "ArrowDown" && shown.length) {
            e.preventDefault();
            setOpen(true);
            return;
          }
          if (visible && e.key === "Enter" && active >= 0 && active < shown.length) {
            e.preventDefault();
            e.stopPropagation();
            pick(shown[active]);
            return;
          }
          if (visible && e.key === "Escape") {
            // Close the list; a second Escape reaches the cell or the dialog.
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
            setActive(-1);
            return;
          }
          onKeyDown?.(e);
        }}
      />
      {visible ? (
        <SuggestionList
          id={listId}
          anchor={inputRef}
          items={shown}
          active={active}
          onHover={setActive}
          onPick={pick}
        />
      ) : null}
    </>
  );
});

function SuggestionList({
  id,
  anchor,
  items,
  active,
  onHover,
  onPick,
}: {
  id: string;
  anchor: React.RefObject<HTMLInputElement | null>;
  items: string[];
  active: number;
  onHover: (i: number) => void;
  onPick: (s: string) => void;
}) {
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = Math.min(Math.max(r.width, 200), window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      // Below the input, or above it when there isn't room below (the bottom of a dialog).
      const below = window.innerHeight - r.bottom;
      setPos(below < 220 && r.top > below ? { left, width, bottom: window.innerHeight - r.top + 4 } : { left, width, top: r.bottom + 4 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);
  useEffect(() => {
    if (active >= 0) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  if (!pos || typeof document === "undefined") return null;
  return createPortal(
    <ul
      ref={listRef}
      id={id}
      role="listbox"
      className={cn(menuPanel, "fixed z-[60] mt-0 max-h-60 overflow-y-auto")}
      style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}
      data-suggest-list
    >
      {items.map((s, i) => (
        <li
          key={s}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          data-index={i}
          className={cn(menuItem, "cursor-pointer truncate", i === active && "bg-[var(--surface-1)]")}
          title={s}
          // Not a click: mousedown would blur the input first, and a cell saves on blur.
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(s);
          }}
          onMouseEnter={() => onHover(i)}
        >
          {s}
        </li>
      ))}
    </ul>,
    document.body,
  );
}
