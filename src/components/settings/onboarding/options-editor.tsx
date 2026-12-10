"use client";

/**
 * The choices of a select / multi-select field: one input per option.
 *
 * Shared by the Onboarding form builder and the Launchpad template builder. Launchpad used to
 * take a "one per line" textarea that rebuilt the list from its trimmed, non-empty lines on
 * every keystroke, so a trailing space vanished as you typed it and Enter could never start a
 * new option. One input per option keeps each option's id stable while its label is edited
 * (answers point at the id), and Enter adds the next option and puts the caret in it.
 */

import { useEffect, useRef, useState } from "react";
import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import type { OnboardingFieldOption } from "@/types/onboarding";

/** The server caps a field at 40 options (validators.ts). */
const MAX_OPTIONS = 40;

function newOptionId(): string {
  return `opt-${crypto.randomUUID().slice(0, 8)}`;
}

export function OptionsEditor({
  options,
  onChange,
}: {
  options: OnboardingFieldOption[];
  onChange: (next: OnboardingFieldOption[]) => void;
}) {
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const [focusId, setFocusId] = useState<string | null>(null);

  // Focus (and select) an option that was just added, once it has rendered.
  useEffect(() => {
    if (!focusId) return;
    const el = inputs.current.get(focusId);
    if (el) {
      el.focus();
      el.select();
      setFocusId(null);
    }
  }, [focusId, options]);

  const addAt = (index: number) => {
    if (options.length >= MAX_OPTIONS) return;
    const option = { id: newOptionId(), label: `Option ${options.length + 1}` };
    const next = [...options];
    next.splice(index, 0, option);
    onChange(next);
    setFocusId(option.id);
  };

  return (
    <div className="space-y-2">
      <span className="app-field-label">Options</span>
      {options.map((o, i) => (
        <div key={o.id} className="flex items-center gap-2">
          <input
            ref={(el) => {
              if (el) inputs.current.set(o.id, el);
              else inputs.current.delete(o.id);
            }}
            aria-label={`Option ${i + 1}`}
            className="app-input text-base sm:text-sm"
            value={o.label}
            onChange={(e) => onChange(options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addAt(i + 1);
              }
            }}
          />
          <button
            type="button"
            onClick={() => onChange(options.filter((_, j) => j !== i))}
            className="shrink-0 text-[var(--text-4)] transition hover:text-[var(--danger-500)]"
            aria-label={`Remove ${o.label || "option"}`}
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
      ))}
      {options.length < MAX_OPTIONS ? (
        <Button
          type="button"
          variant="tertiary"
          size="xs"
          leadingIcon={<PlusIcon className="h-3.5 w-3.5" />}
          onClick={() => addAt(options.length)}
        >
          Add option
        </Button>
      ) : null}
    </div>
  );
}
