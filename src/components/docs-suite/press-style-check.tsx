"use client";

/**
 * Press → Check (§344): the house rules run over the document as it is on screen, each finding a
 * link to where it is. Reports only; nothing is changed for you.
 */

import { useState } from "react";
import { CheckBadgeIcon } from "@heroicons/react/24/outline";

import { Modal } from "@/components/ui/modal";
import { checkHouseStyle, type StyleIssue, type StyleIssueKind } from "@/lib/press-style-check";

const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 text-[12.5px] font-semibold text-[var(--text-2)] transition hover:border-[var(--brand-600)] hover:text-[var(--text-1)] disabled:opacity-60";

const KIND: Record<StyleIssueKind, string> = {
  placeholder: "Placeholder",
  "em-dash": "Em dash",
  free: "\"Free\"",
  "us-spelling": "Spelling",
  tagline: "Second tagline",
};

/** The document's text with, for every character, where it sits in the editor. */
export type PressText = { text: string; positions: number[] };

export function PressStyleCheck({ readText, goTo }: { readText: () => PressText | null; goTo: (pos: number) => void }) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<(StyleIssue & { pos: number })[] | null>(null);

  function run() {
    const read = readText();
    setFound(read ? checkHouseStyle(read.text).map((i) => ({ ...i, pos: read.positions[i.index] ?? 0 })) : []);
    setOpen(true);
  }

  return (
    <>
      <button type="button" className={BTN} onClick={run} title="Check the house style rules">
        <CheckBadgeIcon className="h-4 w-4" aria-hidden />
        Check
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="House style" panelClassName="max-w-lg">
        <div className="space-y-3 p-5">
          {found && !found.length ? (
            <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
              Nothing to fix: no placeholders, em dashes, &ldquo;free&rdquo;, American spellings or second taglines.
            </p>
          ) : null}
          {found && found.length ? (
            <>
              <p className="text-[13px] text-[var(--text-3)]">
                {found.length} {found.length === 1 ? "thing" : "things"} to look at before this goes out.
              </p>
              <ul className="max-h-[50vh] divide-y divide-[var(--border-1)] overflow-y-auto rounded-[8px] border border-[var(--border-2)]">
                {found.map((i) => (
                  <li key={`${i.index}-${i.kind}`}>
                    <button
                      type="button"
                      className="flex w-full items-start gap-3 px-3 py-2 text-left hover:bg-[var(--surface-1)]"
                      onClick={() => {
                        setOpen(false);
                        goTo(i.pos);
                      }}
                    >
                      <span className="w-[104px] shrink-0 font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--brand-700)]">
                        {KIND[i.kind]}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold text-[var(--text-1)]">{i.found}</span>
                        <span className="block text-[12px] text-[var(--text-3)]">{i.advice}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
