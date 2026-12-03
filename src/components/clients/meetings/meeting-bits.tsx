"use client";

/**
 * The small pieces call notes are built from, shared by Portal's Meeting notes card and the
 * client's wiki Meetings section (§195): a kind tile, a series chip, a person bubble, actions
 * grouped by owner, and a speaker-labelled transcript.
 */

import { useState, type ComponentType, type ReactNode } from "react";
import {
  BriefcaseIcon,
  ChatBubbleLeftRightIcon,
  UserGroupIcon,
  VideoCameraIcon,
} from "@heroicons/react/24/solid";
import { cn } from "@/lib/format";
import { initialsFrom } from "@/lib/avatar";
import {
  MEETING_KIND_LABEL,
  SERIES_TONE_CLASS,
  speakerShare,
  type MeetingKind,
  type MeetingSeries,
  type OwnerGroup,
  type SeriesTone,
  type TranscriptTurn,
} from "@/lib/meeting-insights";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";

const KIND_STYLE: Record<MeetingKind, { icon: ComponentType<{ className?: string }>; tone: SeriesTone }> = {
  client: { icon: BriefcaseIcon, tone: "emerald" },
  internal: { icon: UserGroupIcon, tone: "blue" },
  "one-to-one": { icon: ChatBubbleLeftRightIcon, tone: "orange" },
};

/** A coloured icon tile saying what kind of call it was: a client call, a team meeting or a 1:1. */
export function MeetingKindTile({ kind, size = 28 }: { kind: MeetingKind | null; size?: number }) {
  const style = kind ? KIND_STYLE[kind] : null;
  const Icon = style?.icon ?? VideoCameraIcon;
  const tone = style ? SERIES_TONE_CLASS[style.tone].chip : "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]";
  const label = kind ? MEETING_KIND_LABEL[kind] : "Call";
  return (
    <span
      title={label}
      aria-label={label}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-[8px] border", tone)}
      style={{ width: size, height: size }}
    >
      <Icon className="h-[55%] w-[55%]" />
    </span>
  );
}

/** A recurring series as a coloured pill: "● Weekly sync · Every Thursday". */
export function SeriesChip({
  series,
  showCadence = true,
  className,
}: {
  series: Pick<MeetingSeries, "label" | "cadence" | "tone" | "count">;
  showCadence?: boolean;
  className?: string;
}) {
  const tone = SERIES_TONE_CLASS[series.tone];
  return (
    <span
      className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium", tone.chip, className)}
      title={`${series.label} · ${series.count} calls${series.cadence ? ` · ${series.cadence}` : ""}`}
    >
      <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tone.stripe)} />
      <span className="min-w-0 truncate">{series.cadence && showCadence ? series.cadence : `${series.count} calls`}</span>
    </span>
  );
}

const PERSON_TONES: SeriesTone[] = ["blue", "violet", "emerald", "amber", "teal", "orange"];

function toneForName(name: string): SeriesTone {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PERSON_TONES[h % PERSON_TONES.length];
}

/**
 * A person, as a round photo or, without one, coloured initials. The colour comes from the name,
 * so the same person reads the same colour in a transcript, an owner list and a header.
 */
export function PersonBubble({ name, src, size = 24, className }: { name: string; src?: string | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name}
        title={name}
        onError={() => setFailed(true)}
        className={cn("shrink-0 rounded-full border border-[var(--border-1)] object-cover", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const tone = SERIES_TONE_CLASS[toneForName(name)];
  return (
    <span
      title={name}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full border font-semibold", tone.chip, className)}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
    >
      {initialsFrom(name.replace(/\([^)]*\)/g, " ").trim() || name)}
    </span>
  );
}

/** Overlapping bubbles for a call's attendees, with "+N" past the first few. */
export function PeopleStack({ people, max = 4, size = 22 }: { people: Array<{ name: string; src?: string | null }>; max?: number; size?: number }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <span className="flex shrink-0 items-center" title={people.map((p) => p.name).join(", ")}>
      {shown.map((p, i) => (
        <PersonBubble key={`${p.name}-${i}`} name={p.name} src={p.src} size={size} className={cn("ring-2 ring-[var(--surface-0)]", i > 0 && "-ml-1.5")} />
      ))}
      {more > 0 ? (
        <span
          className="-ml-1.5 inline-flex items-center justify-center rounded-full bg-[#272E3F] font-semibold text-white ring-2 ring-[var(--surface-0)]"
          style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
        >
          +{more}
        </span>
      ) : null}
    </span>
  );
}

/** Mono caps label used above each block of a note. */
export function NoteLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]" style={{ fontFamily: MONO }}>
        {children}
      </p>
      {right}
    </div>
  );
}

/**
 * Action items grouped by who owns them, each person with their bubble and how many are still
 * open. `renderItem` draws one item; `photoFor` finds a person's photo when we know them.
 */
export function OwnerActionGroups<T extends { owner: string | null; done?: boolean }>({
  groups,
  renderItem,
  photoFor,
}: {
  groups: OwnerGroup<T>[];
  renderItem: (item: T) => ReactNode;
  photoFor?: (name: string) => string | null;
}) {
  return (
    <div className="space-y-3">
      {groups.map((g) => {
        const open = g.items.filter((i) => !i.done).length;
        return (
          <div key={g.owner ?? "__none"} className="min-w-0">
            <div className="mb-1.5 flex items-center gap-2">
              {g.owner ? (
                <PersonBubble name={g.owner} src={photoFor?.(g.owner)} size={22} />
              ) : (
                <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--border-3)] text-[10px] text-[var(--text-4)]">?</span>
              )}
              <span className="min-w-0 truncate text-[12px] font-semibold text-[var(--text-1)]">{g.owner ?? "No owner named"}</span>
              <span className="ml-auto shrink-0 text-[10px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                {open === 0 ? "ALL DONE" : `${open} OPEN`}
              </span>
            </div>
            <ul className="space-y-1.5 border-l-2 border-[var(--border-1)] pl-3 ml-[10px]">{g.items.map((it, i) => <li key={i}>{renderItem(it)}</li>)}</ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A transcript with speaker labels: a key of who spoke and how much, then each turn under the
 * speaker's bubble, the way a chat reads. Long transcripts show the first 40 turns, then a button.
 */
export function TranscriptView({ turns, photoFor }: { turns: TranscriptTurn[]; photoFor?: (name: string) => string | null }) {
  const [all, setAll] = useState(false);
  const shares = speakerShare(turns);
  const shown = all ? turns : turns.slice(0, 40);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-[8px] border border-[var(--border-1)] bg-[var(--surface-1)] px-3 py-2.5">
        {shares.map((s) => (
          <span key={s.speaker} className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-2)]">
            <PersonBubble name={s.speaker} src={photoFor?.(s.speaker)} size={20} />
            <span className="font-medium">{s.speaker}</span>
            <span className="text-[10px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>{Math.round(s.share * 100)}%</span>
          </span>
        ))}
      </div>
      <ol className="space-y-3">
        {shown.map((t, i) => {
          const same = i > 0 && shown[i - 1].speaker === t.speaker;
          return (
            <li key={i} className={cn("flex gap-2.5", same && "-mt-1.5")}>
              <span className="w-6 shrink-0">{same ? null : <PersonBubble name={t.speaker} src={photoFor?.(t.speaker)} size={24} />}</span>
              <div className="min-w-0 flex-1 border-l border-[var(--border-1)] pl-3">
                {same ? null : (
                  <p className="text-[11px] text-[var(--text-4)]">
                    <span className="font-semibold text-[var(--text-2)]">{t.speaker}</span>
                    {t.at ? <span className="ml-1.5" style={{ fontFamily: MONO }}>{t.at}</span> : null}
                  </p>
                )}
                <p className="break-words text-[13px] leading-relaxed text-[var(--text-1)]">{t.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {turns.length > shown.length ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full rounded-[6px] border border-[var(--border-2)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-3)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          Show the other {turns.length - shown.length} lines
        </button>
      ) : null}
    </div>
  );
}

/** One figure with an icon: the overview tiles above a client's calls. */
export function MeetingStat({
  icon: Icon,
  tone,
  label,
  value,
  hint,
}: {
  icon: ComponentType<{ className?: string }>;
  tone: SeriesTone;
  label: string;
  value: number | string;
  hint?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-[8px] border border-[var(--border-1)] bg-[var(--surface-0)] px-3 py-2.5">
      <span className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border", SERIES_TONE_CLASS[tone].chip)}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-[20px] leading-none text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>{value}</p>
        <p className="mt-1 truncate text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }} title={hint}>
          {label}
        </p>
      </div>
    </div>
  );
}
