"use client";

/**
 * The pieces call notes are built from, shared by Portal's Meeting notes and the client's wiki
 * Meetings section (§195). They reuse what the rest of Foundry already draws people and clients
 * with: the `Avatar` and profile-card shape of the Developers card, the client's logo from
 * `ClientAvatar`, the `NN // LABEL` widget header, and the tone tiles the platform cards use.
 */

import Link from "next/link";
import { useState, type ComponentType, type ReactNode } from "react";
import {
  BriefcaseIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  MicrophoneIcon,
  PlusIcon,
  UserGroupIcon,
  UserIcon,
  VideoCameraIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Spinner } from "@/components/ui/motion/spinner";
import { cn } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { ClientAvatar } from "@/components/codeclear/client-avatar";
import {
  MEETING_KIND_LABEL,
  SERIES_TONE_CLASS,
  speakerShare,
  type MeetingKind,
  type MeetingSeries,
  type OwnerGroup,
  type PersonInfo,
  type SeriesTone,
  type TranscriptTurn,
} from "@/lib/meeting-insights";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";

/** The client a call was with: its name and logo, for badges and the call tile. */
export interface MeetingClient {
  name: string;
  logoUrl: string | null;
}

const KIND_STYLE: Record<MeetingKind, { icon: ComponentType<{ className?: string }>; tone: SeriesTone }> = {
  client: { icon: BriefcaseIcon, tone: "emerald" },
  internal: { icon: UserGroupIcon, tone: "blue" },
  "one-to-one": { icon: ChatBubbleLeftRightIcon, tone: "orange" },
};

/**
 * What kind of call it was. A client call wears the client's logo when they have one, so a
 * list of calls reads by who they were with; a team meeting and a 1:1 get a coloured icon.
 */
export function MeetingKindTile({ kind, client, voice = false, size = 32 }: { kind: MeetingKind | null; client?: MeetingClient | null; /** Recorded on someone's phone (§449), not a call. */ voice?: boolean; size?: number }) {
  const label = voice ? "Phone recording" : kind ? MEETING_KIND_LABEL[kind] : "Call";
  if (kind === "client" && client?.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={client.logoUrl}
        alt=""
        title={`${label} · ${client.name}`}
        className="shrink-0 rounded-[8px] border border-[var(--border-2)] bg-white object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  const style = kind ? KIND_STYLE[kind] : null;
  const Icon = voice ? MicrophoneIcon : (style?.icon ?? VideoCameraIcon);
  const tone = style ? SERIES_TONE_CLASS[style.tone].chip : "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]";
  return (
    <span
      title={label}
      aria-label={label}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-[8px] border", tone)}
      style={{ width: size, height: size }}
    >
      <Icon className="h-[52%] w-[52%]" />
    </span>
  );
}

/** A recurring series as a coloured pill: "● Every Thursday". */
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

/**
 * A person's photo (or initials), the same `Avatar` the Developers card uses. One of the client's
 * people carries the client's logo in the corner, so whose side they're on reads at a glance.
 */
export function PersonAvatar({ person, client, size = 28 }: { person: PersonInfo; client?: MeetingClient | null; size?: number }) {
  return (
    <span className="relative inline-flex shrink-0">
      {/* No hover tooltip: the name is printed beside it everywhere this is used. */}
      <Avatar src={person.src} name={person.name} size={size} title="" />
      {person.side === "client" && client ? (
        // Flex, not inline: an inline wrapper takes a line box and draws a tall pill (§192).
        <span className="absolute -bottom-1 -right-1 flex rounded-full bg-[var(--surface-0)] p-[1.5px] leading-none">
          <ClientAvatar name={client.name} logoUrl={client.logoUrl} size="xs" />
        </span>
      ) : null}
    </span>
  );
}

/** Overlapping avatars for a call's attendees, with "+N" past the first few. */
export function PeopleStack({ people, client, max = 4, size = 22 }: { people: PersonInfo[]; client?: MeetingClient | null; max?: number; size?: number }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <span className="flex shrink-0 items-center" aria-label={people.map((p) => p.name).join(", ")}>
      {shown.map((p, i) => (
        <span key={`${p.name}-${i}`} className={cn("flex rounded-full ring-2 ring-[var(--surface-0)]", i > 0 && "-ml-1")}>
          <Avatar src={p.src} name={p.name} size={size} title="" />
        </span>
      ))}
      {more > 0 ? (
        <span
          className="-ml-1 inline-flex items-center justify-center rounded-full bg-[#272E3F] font-semibold text-white ring-2 ring-[var(--surface-0)]"
          style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
        >
          +{more}
        </span>
      ) : null}
      {client && people.some((p) => p.side === "client") ? (
        <span className="ml-1.5 flex" aria-label={`With ${client.name}`}>
          <ClientAvatar name={client.name} logoUrl={client.logoUrl} size="sm" />
        </span>
      ) : null}
    </span>
  );
}

/**
 * A person as a profile card — the Developers card's shape: avatar, name, role, a mono line,
 * and a link to their Staff profile when there is one. `children` sits underneath (their actions).
 */
export function PersonCard({
  person,
  client,
  meta,
  children,
  className,
  avatar,
  compact = false,
}: {
  person: PersonInfo;
  client?: MeetingClient | null;
  meta?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Drawn instead of the person's photo (the "no owner named" placeholder). */
  avatar?: ReactNode;
  /** A smaller head, for cards that sit inside another card. */
  compact?: boolean;
}) {
  const head = (
    <span className={cn("flex min-w-0 items-start", compact ? "gap-2.5" : "gap-3")}>
      {avatar ?? <PersonAvatar person={person} client={client} size={compact ? 30 : 36} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-[var(--text-1)]">{person.name}</span>
        {(() => {
          // An owner we can't place gets no subtitle rather than a dash.
          const sub = person.role ?? (person.side === "us" ? "Gitwork" : person.side === "client" ? client?.name ?? "Client" : null);
          return sub ? <span className="block truncate text-[12px] text-[var(--text-3)]">{sub}</span> : null;
        })()}
        {meta ? (
          <span className="mt-1 block truncate text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
            {meta}
          </span>
        ) : null}
      </span>
    </span>
  );
  return (
    <div className={cn("flex min-w-0 flex-col rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)]", compact ? "gap-2.5 p-2.5" : "gap-3 p-3", className)}>
      {person.href ? (
        <Link href={person.href} className="block rounded-[6px]">
          {head}
        </Link>
      ) : (
        head
      )}
      {children}
    </div>
  );
}

/**
 * A card section in the house style: a `widget-card` with a `NN // LABEL` header and, on the right,
 * a status or an action.
 */
export function NoteCard({
  n,
  label,
  right,
  children,
  className,
  bodyClassName,
}: {
  n: number;
  label: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("widget-card", className)}>
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">{String(n).padStart(2, "0")}</span>
          {` // ${label.toUpperCase()}`}
        </span>
        {right ? <span className="flex shrink-0 items-center gap-2">{right}</span> : null}
      </div>
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/**
 * Action items grouped by who owns them: each person as a profile card with their items under it.
 * `grid` lays the cards two-up when there is room.
 */
export function OwnerActionGroups<T extends { owner: string | null; done?: boolean }>({
  groups,
  renderItem,
  resolve,
  client,
  grid = false,
  compact = false,
}: {
  groups: OwnerGroup<T>[];
  renderItem: (item: T) => ReactNode;
  resolve: (name: string) => PersonInfo;
  client?: MeetingClient | null;
  /** Two columns where there's room, packed as a masonry so uneven cards leave no gaps. */
  grid?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={cn(grid ? "gap-3 md:columns-2 [&>*]:mb-3 [&>*]:break-inside-avoid" : "space-y-2.5")}>
      {groups.map((g) => {
        const open = g.items.filter((i) => !i.done).length;
        const done = g.items.length - open;
        const person: PersonInfo = g.owner
          ? resolve(g.owner)
          : { name: "No owner named", src: null, role: "Needs someone to pick it up", href: null, side: "unknown" };
        const sub = person.role ?? (person.side === "us" ? "Gitwork" : person.side === "client" ? client?.name ?? "Client" : null);
        const size = compact ? 30 : 34;
        const head = (
          <div className="flex min-w-0 items-center gap-3">
            {g.owner ? <PersonAvatar person={person} client={client} size={size} /> : <NoOwnerAvatar size={size} />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-[var(--text-1)]">{person.name}</p>
              {sub ? <p className="truncate text-[12px] text-[var(--text-3)]">{sub}</p> : null}
            </div>
            <span className="flex shrink-0 items-center gap-1.5">
              {open > 0 ? (
                <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]", SERIES_TONE_CLASS.amber.chip)} style={{ fontFamily: MONO }}>
                  {open} open
                </span>
              ) : null}
              {done > 0 ? (
                <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]", SERIES_TONE_CLASS.emerald.chip)} style={{ fontFamily: MONO }}>
                  {open === 0 ? "All done" : `${done} done`}
                </span>
              ) : null}
            </span>
          </div>
        );
        return (
          <section key={g.owner ?? "__none"} className="overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
            <div className={cn("border-b border-[var(--border-1)] bg-[var(--surface-1)]", compact ? "px-3 py-2" : "px-3.5 py-2.5")}>
              {person.href ? (
                <Link href={person.href} className="block">
                  {head}
                </Link>
              ) : (
                head
              )}
            </div>
            <ul className={cn(compact ? "space-y-1.5 p-2" : "space-y-1.5 p-2.5")}>
              {g.items.map((it, i) => (
                <li key={i}>{renderItem(it)}</li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * A transcript with speaker labels: who spoke and how much (as profile tiles), then each turn
 * under the speaker's avatar. Long transcripts show the first 40 turns, then a button.
 */
export function TranscriptView({
  turns,
  resolve,
  client,
  onPlay,
  playing = -1,
}: {
  turns: TranscriptTurn[];
  resolve: (name: string) => PersonInfo;
  client?: MeetingClient | null;
  /** Where there's sound: hear it from this turn. */
  onPlay?: (turn: number) => void;
  /** The turn being heard now. */
  playing?: number;
}) {
  const [all, setAll] = useState(false);
  const shares = speakerShare(turns);
  const shown = all || playing >= 40 ? turns : turns.slice(0, 40);
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-3">
        {shares.map((s) => {
          const p = resolve(s.speaker);
          return (
            <div key={s.speaker} className="flex min-w-0 items-center gap-2.5 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] p-2.5">
              <PersonAvatar person={p} client={client} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-semibold text-[var(--text-1)]">{p.name}</span>
                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--surface-1)]">
                  <span className="block h-full rounded-full bg-[var(--brand-500)]" style={{ width: `${Math.max(4, Math.round(s.share * 100))}%` }} />
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>{Math.round(s.share * 100)}%</span>
            </div>
          );
        })}
      </div>
      <ol className="space-y-3">
        {shown.map((t, i) => {
          const same = !onPlay && i > 0 && shown[i - 1].speaker === t.speaker; // with sound, every turn keeps its time to press
          const p = resolve(t.speaker);
          return (
            <li key={i} className={cn("flex gap-2.5", same && "-mt-1.5")}>
              <span className="w-7 shrink-0">{same ? null : <PersonAvatar person={p} client={client} size={26} />}</span>
              <div className="min-w-0 flex-1 border-l border-[var(--border-1)] pl-3">
                {same ? null : (
                  <p className="text-[11px] text-[var(--text-4)]">
                    <span className="font-semibold text-[var(--text-2)]">{p.name}</span>
                    {t.at && onPlay ? (
                      <button type="button" onClick={() => onPlay(i)} aria-label={`Play from ${t.at}`} className="ml-1 rounded-[4px] px-1 py-0.5 text-[var(--accent)] hover:bg-[var(--surface-1)] hover:underline" style={{ fontFamily: MONO }}>
                        {t.at}
                      </button>
                    ) : t.at ? (
                      <span className="ml-1.5" style={{ fontFamily: MONO }}>{t.at}</span>
                    ) : null}
                  </p>
                )}
                <p className={cn("break-words text-[13px] leading-relaxed transition-colors", i === playing ? "text-[var(--accent)]" : "text-[var(--text-1)]")}>{t.text}</p>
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
    <div className="flex min-w-0 items-center gap-3 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2.5">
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

/** The placeholder for actions nobody was named for: a dashed outline, not someone's initials. */
export function NoOwnerAvatar({ size = 36 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--text-4)] text-[var(--text-4)]"
      style={{ width: size, height: size }}
    >
      <UserIcon className="h-[45%] w-[45%]" />
    </span>
  );
}

/** A call's date as a small calendar leaf: month, day, weekday. */
export function DateTile({ iso, size = "md" }: { iso: string | null; size?: "sm" | "md" }) {
  const d = iso ? new Date(iso) : null;
  const w = size === "sm" ? 40 : 48;
  return (
    <span
      className="inline-flex shrink-0 flex-col overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] text-center"
      style={{ width: w }}
      aria-label={d ? d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Date not recorded"}
    >
      <span className="bg-[var(--brand-600)] py-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-white" style={{ fontFamily: MONO }}>
        {d ? d.toLocaleDateString("en-GB", { month: "short" }) : "—"}
      </span>
      <span className={cn("leading-none text-[var(--text-1)]", size === "sm" ? "pt-1 text-[17px]" : "pt-1.5 text-[20px]")} style={{ fontFamily: "var(--font-display)" }}>
        {d ? d.getDate() : "?"}
      </span>
      <span className="pb-1 pt-0.5 text-[9px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
        {d ? d.toLocaleDateString("en-GB", { weekday: "short" }) : ""}
      </span>
    </span>
  );
}

/** How many of a call's actions are done, as a thin bar and a mono count. */
export function ActionProgress({ done, total, className }: { done: number; total: number; className?: string }) {
  if (total === 0) return null;
  const pct = Math.round((done / total) * 100);
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <span className="h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <span
          className={cn("block h-full rounded-full", done === total ? "bg-[var(--success-500)]" : "bg-[var(--brand-500)]")}
          style={{ width: `${Math.max(done ? 6 : 0, pct)}%` }}
        />
      </span>
      <span className="shrink-0 text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
        {done === total ? "All done" : `${done} of ${total} done`}
      </span>
    </span>
  );
}

/**
 * One action item, the way a to-do list draws it: a circle to tick it off, the title, its detail
 * (two lines, the rest on click), and a small "Add to board" underneath. No hover-only controls:
 * what you can do is always shown.
 */
export function ActionRow({
  title,
  text,
  done,
  meta,
  onToggleDone,
  toggling = false,
  board,
}: {
  title: string;
  text?: string | null;
  done: boolean;
  meta?: ReactNode;
  onToggleDone?: () => void;
  toggling?: boolean;
  board?: { on: boolean; busy: boolean; onAdd: () => void; onRemove?: () => void } | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const detail = text && text.trim() !== title.trim() ? text.trim() : null;
  return (
    <div className={cn("flex items-start gap-2.5 rounded-[8px] border px-3 py-2.5", done ? "border-[var(--border-1)] bg-[var(--surface-1)]" : "border-[var(--border-1)] bg-[var(--surface-0)]")}>
      {onToggleDone ? (
        <button
          type="button"
          onClick={onToggleDone}
          disabled={toggling}
          aria-pressed={done}
          aria-label={done ? "Mark as not done" : "Mark done"}
          className={cn(
            "mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 transition-colors disabled:opacity-60",
            done ? "border-[var(--success-500)] bg-[var(--success-500)] text-white" : "border-[var(--border-2)] text-transparent hover:border-[var(--success-500)]",
          )}
        >
          {toggling ? <Spinner /> : <CheckIcon className="h-3 w-3" strokeWidth={3} />}
        </button>
      ) : (
        <span
          aria-label={done ? "Done" : "Open"}
          className={cn(
            "mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2",
            done ? "border-[var(--success-500)] bg-[var(--success-500)] text-white" : "border-[var(--border-2)] text-transparent",
          )}
        >
          <CheckIcon className="h-3 w-3" strokeWidth={3} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className={cn("break-words text-[13px] font-medium leading-snug", done ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]")}>{title}</p>
        {detail ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={cn("mt-0.5 block w-full text-left text-[12px] leading-snug text-[var(--text-3)]", !expanded && "line-clamp-2")}
          >
            {detail}
          </button>
        ) : null}
        {meta || board ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {board ? (
              board.on ? (
                <span className="inline-flex items-center gap-1">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--success-500)] px-2 py-0.5 text-[11px] font-medium text-[var(--success-text)]">
                    <CheckIcon className="h-3 w-3" strokeWidth={2.5} />
                    On the board
                  </span>
                  {board.onRemove ? (
                    <button
                      type="button"
                      onClick={board.onRemove}
                      disabled={board.busy}
                      aria-label="Take it off the board"
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-4)] transition-colors hover:text-[var(--danger-500)] disabled:opacity-50"
                    >
                      {board.busy ? <Spinner /> : <XMarkIcon className="h-3.5 w-3.5" />}
                    </button>
                  ) : null}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={board.onAdd}
                  disabled={board.busy}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
                >
                  {board.busy ? <Spinner /> : <PlusIcon className="h-3 w-3" strokeWidth={2.5} />}
                  Add to board
                </button>
              )
            ) : null}
            {meta}
          </div>
        ) : null}
      </div>
    </div>
  );
}
