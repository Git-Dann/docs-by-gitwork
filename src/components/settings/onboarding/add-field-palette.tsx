"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bars3BottomLeftIcon,
  Bars3Icon,
  EnvelopeIcon,
  PhoneIcon,
  LinkIcon,
  HashtagIcon,
  ChevronUpDownIcon,
  ListBulletIcon,
  CheckIcon,
  InformationCircleIcon,
  MagnifyingGlassIcon,
  BanknotesIcon,
} from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { FIELD_TYPE_REGISTRY } from "@/lib/onboarding/field-types";
import { SYSTEM_FIELDS, SYSTEM_FIELD_GROUPS, systemFieldDef } from "@/lib/onboarding/system-fields";
import type { OnboardingFieldDef, OnboardingFieldType } from "@/types/onboarding";

type IconType = React.ComponentType<React.SVGProps<SVGSVGElement>>;

const TYPE_ICON: Record<OnboardingFieldType, IconType> = {
  short_text: Bars3BottomLeftIcon,
  long_text: Bars3Icon,
  email: EnvelopeIcon,
  phone: PhoneIcon,
  url: LinkIcon,
  number: HashtagIcon,
  select: ChevronUpDownIcon,
  multiselect: ListBulletIcon,
  checkbox: CheckIcon,
  static: InformationCircleIcon,
  bank_details: BanknotesIcon,
};

function newId(): string {
  return `f-${crypto.randomUUID().slice(0, 8)}`;
}

export interface AddFieldPaletteProps {
  open: boolean;
  onClose: () => void;
  /** Called with a ready-to-insert field def. */
  onPick: (field: OnboardingFieldDef) => void;
  /** systemKeys already present in the form — hidden from the Client details list. */
  usedSystemKeys: Set<string>;
}

const rowClass =
  "flex w-full items-center gap-3 rounded-[6px] px-2 py-2 text-left transition hover:bg-[var(--surface-1)] focus-visible:bg-[var(--surface-1)] focus-visible:outline-none";

/**
 * "Add a field": a searchable dialog. A `Modal`, so it gets Escape, a focus trap and focus
 * restore for free; the search box takes focus when it opens.
 */
export function AddFieldPalette({ open, onClose, onPick, usedSystemKeys }: AddFieldPaletteProps) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // Modal focuses its first control (the close button) in its own effect, which runs after
  // this one; wait a frame so the search box ends up with focus.
  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => searchRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const q = query.trim().toLowerCase();
  const matches = (...text: (string | undefined)[]) =>
    !q || text.some((t) => t?.toLowerCase().includes(q));

  const groups = useMemo(
    () =>
      SYSTEM_FIELD_GROUPS.map((group) => ({
        ...group,
        keys: Object.values(SYSTEM_FIELDS)
          .filter((f) => f.group === group.key && !usedSystemKeys.has(f.systemKey))
          .map((f) => f.systemKey),
      })),
    [usedSystemKeys],
  );
  const customTypes = Object.values(FIELD_TYPE_REGISTRY).filter((m) => m.custom);

  const shownGroups = groups
    .map((g) => ({ ...g, keys: g.keys.filter((k) => matches(SYSTEM_FIELDS[k].label, g.label)) }))
    .filter((g) => g.keys.length > 0);
  const shownCustom = customTypes.filter((m) => matches(m.displayName, m.description));

  const close = () => {
    setQuery("");
    onClose();
  };

  const pickSystem = (systemKey: string) => {
    const def = systemFieldDef(systemKey);
    if (def) onPick(def);
    close();
  };

  const pickCustom = (type: OnboardingFieldType) => {
    const base = FIELD_TYPE_REGISTRY[type].makeDefault();
    onPick({ id: newId(), ...base });
    close();
  };

  return (
    <Modal open={open} onClose={close} title="Add a field" panelClassName="app-dialog-fixed w-full max-w-lg">
      <div className="shrink-0 border-b border-[var(--border-3)] px-4 py-3">
        <label className="relative block">
          <span className="sr-only">Search fields</span>
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search fields"
            className="app-input pl-9 text-base sm:text-sm"
          />
        </label>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {shownGroups.length > 0 ? (
          <section>
            <h3 className="text-sm font-semibold text-[var(--text-1)]">Client details</h3>
            <p className="text-xs text-[var(--text-4)]">Saved straight onto the client record.</p>
            <div className="mt-2 space-y-3">
              {shownGroups.map((group) => (
                <div key={group.key}>
                  <p className="px-2 pb-1 text-[11px] font-medium text-[var(--text-3)]">{group.label}</p>
                  <ul className="grid grid-cols-1 sm:grid-cols-2">
                    {group.keys.map((key) => {
                      const entry = SYSTEM_FIELDS[key];
                      const Icon = TYPE_ICON[entry.type];
                      return (
                        <li key={key}>
                          <button type="button" onClick={() => pickSystem(key)} className={rowClass}>
                            <Icon className="h-4 w-4 shrink-0 text-[var(--brand-700)]" />
                            <span className="min-w-0 truncate text-sm text-[var(--text-1)]">{entry.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {shownCustom.length > 0 ? (
          <section className={shownGroups.length > 0 ? "border-t border-[var(--border-3)] pt-4" : undefined}>
            <h3 className="text-sm font-semibold text-[var(--text-1)]">Your own questions</h3>
            <p className="text-xs text-[var(--text-4)]">Answers show on the review screen, not on the client record.</p>
            <ul className="mt-2">
              {shownCustom.map((meta) => {
                const Icon = TYPE_ICON[meta.type];
                return (
                  <li key={meta.type}>
                    <button type="button" onClick={() => pickCustom(meta.type)} className={`${rowClass} items-start`}>
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-700)]" />
                      <span className="min-w-0">
                        <span className="block text-sm text-[var(--text-1)]">{meta.displayName}</span>
                        <span className="block text-xs leading-5 text-[var(--text-4)]">{meta.description}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {shownGroups.length === 0 && shownCustom.length === 0 ? (
          <p className="py-6 text-center text-sm text-[var(--text-4)]">No fields match “{query}”.</p>
        ) : null}
      </div>
    </Modal>
  );
}
