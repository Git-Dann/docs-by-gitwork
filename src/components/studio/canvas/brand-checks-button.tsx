"use client";

// Studio Canvas — the brand checks button in the top bar (§300). Reads "On brand" or "N to check";
// the list says what and where, and clicking a finding opens its slide and selects the layer.

import { CheckCircleIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { menuPanel } from "../../ui/menu-styles";
import type { BrandCheck } from "./brand-checks";

export interface SlideCheck extends BrandCheck {
  slide: number;
}

export function BrandChecksButton({ checks, slides, onPick }: { checks: SlideCheck[]; slides: number; onPick: (c: SlideCheck) => void }) {
  const clean = checks.length === 0;
  return (
    <Popover>
      <PopoverButton className={"app-button app-button-sm " + (clean ? "app-button-secondary" : "border-[#B45309] text-[#B45309]")}>
        {clean ? <CheckCircleIcon className="h-4 w-4" /> : <ExclamationTriangleIcon className="h-4 w-4" />}
        {clean ? "On brand" : `${checks.length} to check`}
      </PopoverButton>
      <PopoverPanel anchor="bottom end" className={menuPanel + " mt-1.5 w-[340px] p-3"}>
        {({ close }) => (
          <>
            <div className="mb-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">Brand checks</div>
            {clean ? (
              <p className="text-[13px] text-[var(--text-2)]">Brand fonts and colours, readable text, nothing in the safe area.</p>
            ) : (
              <ul className="max-h-[320px] space-y-0.5 overflow-y-auto">
                {checks.map((c, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="w-full rounded-[8px] px-2 py-1.5 text-left text-[13px] text-[var(--text-2)] hover:bg-[var(--surface-1)]"
                      onClick={() => {
                        onPick(c);
                        close();
                      }}
                    >
                      {slides > 1 ? <span className="mr-1.5 font-mono text-[10px] text-[var(--text-4)]">S{c.slide + 1}</span> : null}
                      {c.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </PopoverPanel>
    </Popover>
  );
}
