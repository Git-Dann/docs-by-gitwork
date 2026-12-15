"use client";

/**
 * Pick a Slack channel by typing (§351). The Edit client dialog used a native select of every
 * channel in the workspace, which on a busy Slack was a long scroll with no way to search. This
 * is a combobox: type part of a name and the list narrows, channels Foundry is already in come
 * first, and the ones it would need inviting to are marked rather than suffixed "(invite bot)".
 *
 * The list is anchored, so Headless UI portals it to the body and the dialog can't clip it.
 */

import { Fragment, useMemo, useState } from "react";
import { Combobox, ComboboxButton, ComboboxInput, ComboboxOption, ComboboxOptions } from "@headlessui/react";
import { CheckIcon, ChevronUpDownIcon, HashtagIcon, LockClosedIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { fuzzySearch } from "@/lib/fuzzy-search";
import type { SlackAvailableChannel } from "@/lib/api";

const NONE = { id: "", name: "", isPrivate: false, isMember: true, memberCount: 0 } satisfies SlackAvailableChannel;

function ChannelIcon({ channel, className }: { channel: SlackAvailableChannel; className?: string }) {
  const Icon = channel.isPrivate ? LockClosedIcon : HashtagIcon;
  return <Icon aria-hidden className={cn("h-3.5 w-3.5 shrink-0 text-[var(--text-4)]", className)} />;
}

export function SlackChannelPicker({
  label,
  value,
  onChange,
  channels,
  loading,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  channels: SlackAvailableChannel[];
  loading?: boolean;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const current = channels.find((c) => c.id === value) ?? (value ? { ...NONE, id: value, name: value } : null);

  // Foundry's channels first, then the ones it would need inviting to; each group A–Z unless a
  // search is ranking them.
  const options = useMemo(() => {
    const found = fuzzySearch(channels, query, (c) => [c.name]);
    if (query.trim()) return found.slice(0, 60);
    return [...found].sort((a, b) => Number(b.isMember) - Number(a.isMember) || a.name.localeCompare(b.name));
  }, [channels, query]);
  const firstInvite = options.findIndex((c) => !c.isMember);

  return (
    <Combobox
      value={current}
      by={(a: SlackAvailableChannel | null, b: SlackAvailableChannel | null) => (a?.id ?? "") === (b?.id ?? "")}
      onChange={(c: SlackAvailableChannel | null) => {
        onChange(c?.id ?? "");
        setQuery("");
      }}
      onClose={() => setQuery("")}
      disabled={disabled || loading}
      immediate
    >
      {({ open }) => (
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
            {current?.id ? <ChannelIcon channel={current} /> : <HashtagIcon aria-hidden className="h-3.5 w-3.5 text-[var(--text-4)]" />}
          </span>
          <ComboboxInput
            aria-label={label}
            className="app-input pl-8 pr-9 text-base sm:text-sm"
            placeholder={loading ? "Loading channels…" : "None · type to search"}
            displayValue={(c: SlackAvailableChannel | null) => (c?.id ? c.name : "")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Escape closes the list, not the whole dialog behind it.
              if (e.key === "Escape" && open) e.nativeEvent.stopImmediatePropagation();
            }}
          />
          <ComboboxButton className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--text-4)] hover:text-[var(--text-2)]">
            <ChevronUpDownIcon aria-hidden className="h-4 w-4" />
          </ComboboxButton>

          <ComboboxOptions
            anchor="bottom start"
            className="z-[80] max-h-72 w-[var(--input-width)] min-w-[280px] overflow-y-auto rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-1.5 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)] [--anchor-gap:4px] empty:invisible"
          >
            {!query.trim() ? (
              <ComboboxOption
                value={null}
                className="flex cursor-default items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] text-[var(--text-3)] data-[focus]:bg-[var(--surface-1)]"
              >
                <span className="w-3.5" />
                No channel
              </ComboboxOption>
            ) : null}
            {options.map((c, i) => (
              <Fragment key={c.id}>
                {i === firstInvite && i > 0 ? (
                  <p className="mt-1.5 border-t border-[var(--border-2)] px-2.5 pb-1 pt-2 font-mono text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]">
                    Foundry isn&rsquo;t in these yet
                  </p>
                ) : null}
                <ComboboxOption
                  value={c}
                  className="group flex cursor-default items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] text-[var(--text-1)] data-[focus]:bg-[var(--surface-1)]"
                >
                  <ChannelIcon channel={c} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  {!c.isMember ? (
                    <span className="shrink-0 text-[11px] text-[var(--text-4)]">invite Foundry</span>
                  ) : c.memberCount ? (
                    <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-4)]">{c.memberCount}</span>
                  ) : null}
                  <CheckIcon aria-hidden className="hidden h-3.5 w-3.5 shrink-0 text-[var(--brand-700)] group-data-[selected]:block" />
                </ComboboxOption>
              </Fragment>
            ))}
            {options.length === 0 ? (
              <p className="px-2.5 py-1.5 text-[12px] text-[var(--text-4)]">No channel matches &ldquo;{query.trim()}&rdquo;.</p>
            ) : null}
          </ComboboxOptions>
        </div>
      )}
    </Combobox>
  );
}
