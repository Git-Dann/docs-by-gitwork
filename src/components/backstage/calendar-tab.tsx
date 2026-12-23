"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FlagIcon,
  GlobeAltIcon,
  UsersIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  useBackstageCalendar,
  useBackstageCalendarTimeline,
  useCalendarConnections,
  useTeamCalendarEvents,
  useMonthAbsences,
} from "@/hooks/use-backstage";
import { usePermissions } from "@/hooks/use-permissions";
import { BackstagePanel } from "@/components/backstage/panel";
import { cn } from "@/lib/format";
import { splitCalendarPicker } from "@/lib/backstage/calendar-picker";
import { localToday } from "@/lib/my-work/views";
import type {
  AbsenceDTO,
  AbsenceKind,
  CalendarConnectionMember,
  CalendarDay,
  CalendarLeaveBar,
  CalendarTimelineBlock,
  CalendarTimelineMilestone,
  LeaveType,
  TeamCalendarEvent,
} from "@/types/backstage";

const MONTH_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
});

const DAY_HEADING_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Viewer's hidden-holiday-country preference. Workspace-wide which countries
// EXIST (UK + PK by default, configured server-side); this just lets each
// person hide ones they don't care about on their own view.
const HIDDEN_COUNTRIES_KEY = "backstage:calendar:hiddenHolidayCountries";

// Admin-only Portal Gantt overlay prefs.
const TIMELINE_ENABLED_KEY = "backstage:calendar:timelineEnabled";
const TIMELINE_WEEKDAY_KEY = "backstage:calendar:timelineWeekday"; // "mon" | "fri"
// Clients the viewer has hidden from the overlay (default empty = all shown, so
// new clients appear automatically — mirrors the holiday-country hidden set).
const HIDDEN_TIMELINE_CLIENTS_KEY = "backstage:calendar:hiddenTimelineClients";

type TimelineWeekday = "mon" | "fri";

const REGION_NAMES =
  typeof Intl !== "undefined" && "DisplayNames" in Intl
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

function countryName(code: string): string {
  try {
    return REGION_NAMES?.of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

// Referentially stable so the state's fallback identity never changes between
// renders. Never mutated — every writer builds a new Set (see toggleCountry).
const EMPTY_SET: Set<string> = new Set<string>();

/**
 * Read a `localStorage` preference WITHOUT breaking hydration.
 *
 * ⚠️ `useState(readThing)` where `readThing` returns one value on the server and
 * another in the browser is React error #418 — the server renders the fallback,
 * the client's first render reads storage, the two trees disagree, and React
 * throws away the whole server-rendered tree and re-renders on the client. It
 * was firing on /app/backstage for anyone who had ever touched the calendar
 * filters, which is everyone who uses it.
 *
 * The rule is the one `backstage-workspace.tsx` already records for
 * `useSearchParams`: render the SAME thing on both sides, then adopt the stored
 * value after mount. One extra render, no mismatch.
 *
 * The reader must be a stable module-level function — it is deliberately not a
 * dependency, so an inline arrow would re-adopt on every render and stamp on
 * whatever the user had just changed.
 */
function useStoredPreference<T>(read: () => T, fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    setValue(read());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [value, setValue] as const;
}

function readHiddenCountries(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(HIDDEN_COUNTRIES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function readTimelineEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(TIMELINE_ENABLED_KEY) === "1";
}

function readTimelineWeekday(): TimelineWeekday {
  if (typeof window === "undefined") return "mon";
  return window.localStorage.getItem(TIMELINE_WEEKDAY_KEY) === "fri" ? "fri" : "mon";
}

function readHiddenTimelineClients(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(HIDDEN_TIMELINE_CLIENTS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

// Which colleagues' Google Calendars the viewer has chosen to overlay.
const SELECTED_CALENDARS_KEY = "backstage:calendar:selectedCalendars";

function readSelectedCalendars(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(SELECTED_CALENDARS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function hasSelectedCalendarPreference(): boolean {
  return typeof window !== "undefined" && window.localStorage.getItem(SELECTED_CALENDARS_KEY) !== null;
}

// Stable per-member colour for overlaid calendar events.
const MEMBER_DOTS = [
  "bg-blue-500",
  "bg-emerald-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-amber-500",
  "bg-cyan-500",
  "bg-fuchsia-500",
  "bg-teal-500",
];

function memberDot(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return MEMBER_DOTS[h % MEMBER_DOTS.length];
}

// Feature-block accent palette, keyed by FeatureBlock.color (mirrors gantt-chart.tsx).
const BLOCK_TONES: Record<string, { dot: string; pill: string }> = {
  blue: { dot: "bg-blue-500", pill: "border-blue-200 bg-blue-50 text-blue-800" },
  violet: { dot: "bg-violet-500", pill: "border-violet-200 bg-violet-50 text-violet-800" },
  emerald: { dot: "bg-emerald-500", pill: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  amber: { dot: "bg-amber-500", pill: "border-amber-200 bg-amber-50 text-amber-800" },
  rose: { dot: "bg-rose-500", pill: "border-rose-200 bg-rose-50 text-rose-800" },
  slate: { dot: "bg-[var(--text-4)]", pill: "border-[var(--border-2)] bg-[var(--surface-2)] text-[var(--text-2)]" },
};

function blockTone(color?: string | null) {
  return BLOCK_TONES[color ?? "blue"] ?? BLOCK_TONES.blue;
}

// Same-day absence styling per kind.
const ABSENCE_META: Record<AbsenceKind, { label: string; emoji: string; pill: string; dot: string }> = {
  AWAY: { label: "Away", emoji: "🌴", pill: "border-teal-200 bg-teal-50 text-teal-800", dot: "bg-teal-500" },
  ILL: { label: "Ill", emoji: "🤒", pill: "border-rose-200 bg-rose-50 text-rose-800", dot: "bg-rose-500" },
  WFH: { label: "WFH", emoji: "🏠", pill: "border-sky-200 bg-sky-50 text-sky-800", dot: "bg-sky-500" },
  APPOINTMENT: { label: "Appt", emoji: "📅", pill: "border-amber-200 bg-amber-50 text-amber-800", dot: "bg-amber-500" },
};

/**
 * The styling for an absence kind. `Absence.kind` is a plain text column, so a value outside the
 * four known kinds (an older row, an API caller) must not crash the whole calendar: it reads as Away.
 */
function absenceMeta(kind: string) {
  return ABSENCE_META[kind as AbsenceKind] ?? ABSENCE_META.AWAY;
}

// The grid-day ISO keys an event covers. Google all-day `end` is exclusive.
function eventDayKeys(ev: TeamCalendarEvent): string[] {
  const startIso = ev.start.slice(0, 10);
  const cur = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${ev.end.slice(0, 10)}T00:00:00Z`);
  if (ev.allDay) end.setUTCDate(end.getUTCDate() - 1);
  const keys: string[] = [];
  let guard = 0;
  while (cur <= end && guard < 90) {
    keys.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return keys.length ? keys : [startIso];
}

function eventTime(ev: TeamCalendarEvent): string {
  if (ev.allDay) return "all day";
  const d = new Date(ev.start);
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

const LEAVE_COLOURS: Record<LeaveType, { bar: string; dot: string; label: string }> = {
  ANNUAL: {
    bar: "bg-[var(--brand-100)] text-[var(--brand-800)] border-[var(--brand-300)]",
    dot: "bg-[var(--brand-500)]",
    label: "Annual",
  },
  SICK: {
    bar: "bg-amber-100 text-amber-800 border-amber-300",
    dot: "bg-amber-500",
    label: "Sick",
  },
  UNPAID: {
    bar: "bg-[var(--surface-2)] text-[var(--text-2)] border-[var(--border-1)]",
    dot: "bg-[var(--text-4)]",
    label: "Unpaid",
  },
  OTHER: {
    bar: "bg-violet-100 text-violet-800 border-violet-300",
    dot: "bg-violet-500",
    label: "Other",
  },
};

function nextMonth(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

function prevMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

function firstOfMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

function todayKey(): string {
  // §430: the person's own calendar day, not UTC's (which is yesterday before 1am in BST).
  return localToday();
}

// True when a dated block is active anywhere within [weekStart, weekEnd] (ISO day keys).
function blockActiveInWeek(
  block: CalendarTimelineBlock,
  weekStartKey: string,
  weekEndKey: string,
): boolean {
  const s = block.startDate.slice(0, 10);
  const e = block.endDate.slice(0, 10);
  return s <= weekEndKey && e >= weekStartKey;
}

export function CalendarTab({ number = "01" }: { number?: string }) {
  const today = new Date();
  const [{ year, month }, setView] = useState<{ year: number; month: number }>({
    year: today.getUTCFullYear(),
    month: today.getUTCMonth() + 1,
  });
  const cal = useBackstageCalendar(year, month);

  const { isAdminOrAbove } = usePermissions();

  const [hiddenCountries, setHiddenCountries] = useStoredPreference(readHiddenCountries, EMPTY_SET);

  // The selected day. Defaults to today. On a wide screen its details open in a panel over the
  // calendar, beside the day, so the grid keeps the full width; below lg they sit under the grid.
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [flyover, setFlyover] = useState<FlyoverPlace | null>(null);
  const gridWrap = useRef<HTMLDivElement>(null);
  const flyoverRef = useRef<HTMLDivElement>(null);

  function selectDay(date: string, index: number, cell: HTMLElement) {
    if (flyover && date === selectedDate) {
      setFlyover(null);
      return;
    }
    setSelectedDate(date);
    const wrap = gridWrap.current;
    if (!wrap) return;
    const w = wrap.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    const row = Math.floor(index / 7);
    const rows = Math.ceil(flatDays.length / 7);
    // Beside the day, on whichever side has the room (right first), else inside the calendar's
    // right edge. Level with the day's row, from its bottom edge in the lower half so the panel
    // never runs off the calendar.
    const PANEL = 320 + 8;
    const fitsRight = c.right + PANEL <= w.right;
    const fitsLeft = c.left - PANEL >= w.left;
    setFlyover({
      ...(fitsRight
        ? { side: "left" as const, inset: c.right - w.left + 8 }
        : fitsLeft
          ? { side: "right" as const, inset: w.right - c.left + 8 }
          : { side: "right" as const, inset: 8 }),
      ...(row < rows / 2 ? { top: c.top - w.top } : { bottom: w.bottom - c.bottom }),
    });
  }

  // Escape or a click anywhere but the panel or a day closes it.
  useEffect(() => {
    if (!flyover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFlyover(null);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (flyoverRef.current?.contains(t)) return;
      if (t instanceof Element && t.closest("[data-calendar-day]")) return;
      setFlyover(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [flyover]);

  // Admin-only Portal Gantt overlay.
  const [timelineEnabled, setTimelineEnabled] = useStoredPreference(readTimelineEnabled, false);
  const [timelineWeekday, setTimelineWeekday] = useStoredPreference<TimelineWeekday>(readTimelineWeekday, "mon");
  const [hiddenClients, setHiddenClients] = useStoredPreference(readHiddenTimelineClients, EMPTY_SET);
  const timelineOn = isAdminOrAbove && timelineEnabled;
  const timeline = useBackstageCalendarTimeline(year, month, timelineOn);

  const holidayCountries = cal.data?.holidayCountries ?? [];

  function gotoMonth(next: { year: number; month: number }) {
    setFlyover(null);
    setView(next);
    setSelectedDate(firstOfMonthKey(next.year, next.month));
  }

  function toggleCountry(code: string) {
    setHiddenCountries((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(HIDDEN_COUNTRIES_KEY, JSON.stringify(Array.from(next)));
      }
      return next;
    });
  }

  function toggleTimeline() {
    setTimelineEnabled((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(TIMELINE_ENABLED_KEY, next ? "1" : "0");
      }
      return next;
    });
  }

  function chooseWeekday(day: TimelineWeekday) {
    setTimelineWeekday(day);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(TIMELINE_WEEKDAY_KEY, day);
    }
  }

  function persistHiddenClients(next: Set<string>) {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(HIDDEN_TIMELINE_CLIENTS_KEY, JSON.stringify(Array.from(next)));
    }
  }

  function toggleClientVisible(clientId: string) {
    setHiddenClients((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      persistHiddenClients(next);
      return next;
    });
  }

  // "All" → show everything (empty hidden set, so future clients show too).
  // "None" → hide every currently-listed client.
  function setAllClientsHidden(hidden: boolean, ids: string[]) {
    const next = hidden ? new Set(ids) : new Set<string>();
    persistHiddenClients(next);
    setHiddenClients(next);
  }

  // ── Google Calendar overlay ──
  const connections = useCalendarConnections();
  const connectionMembers = useMemo(() => connections.data?.members ?? [], [connections.data?.members]);
  const [selectedCalendars, setSelectedCalendars] = useStoredPreference(readSelectedCalendars, EMPTY_SET);
  useEffect(() => {
    const self = connectionMembers.find((m) => m.isSelf);
    if (!self || hasSelectedCalendarPreference()) return;
    setSelectedCalendars((prev) => {
      if (prev.has(self.id)) return prev;
      const next = new Set(prev);
      next.add(self.id);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(SELECTED_CALENDARS_KEY, JSON.stringify(Array.from(next)));
      }
      return next;
    });
  // `setSelectedCalendars` is a useState setter and therefore stable; ESLint
  // cannot see that through the custom hook, so it is listed rather than
  // silenced — listing a stable value costs nothing and keeps the rule honest.
  }, [connectionMembers, setSelectedCalendars]);
  const selectedIds = Array.from(selectedCalendars);
  const teamEvents = useTeamCalendarEvents(year, month, selectedIds);

  function toggleCalendar(userId: string) {
    setSelectedCalendars((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(SELECTED_CALENDARS_KEY, JSON.stringify(Array.from(next)));
      }
      return next;
    });
  }

  // Index overlaid events by the grid-day ISO they fall on.
  const eventsByDay = new Map<string, TeamCalendarEvent[]>();
  for (const ev of teamEvents.data?.events ?? []) {
    for (const key of eventDayKeys(ev)) {
      const list = eventsByDay.get(key) ?? [];
      list.push(ev);
      eventsByDay.set(key, list);
    }
  }

  // ── Absences overlay (team-wide, always on) ──
  const absences = useMonthAbsences(year, month);
  const absencesByDay = new Map<string, AbsenceDTO[]>();
  for (const a of absences.data ?? []) {
    // Expand across the absence's day range (endDate inclusive; null → single day).
    const cur = new Date(a.date.slice(0, 10) + "T00:00:00Z");
    const end = new Date((a.endDate ?? a.date).slice(0, 10) + "T00:00:00Z");
    let guard = 0;
    while (cur <= end && guard < 60) {
      const key = cur.toISOString().slice(0, 10);
      const list = absencesByDay.get(key) ?? [];
      list.push(a);
      absencesByDay.set(key, list);
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
    }
  }

  // ── Portal Gantt overlay → per-day markers ──
  // For each week a block is active, drop ONE marker on the chosen weekday cell
  // (Mon or Fri) — a consistent weekly "where are we" slot per client.
  const markersByDay = new Map<string, CalendarTimelineBlock[]>();
  const milestonesByDay = new Map<string, CalendarTimelineMilestone[]>();
  if (timelineOn && cal.data) {
    const weekdayIndex = timelineWeekday === "fri" ? 4 : 0;
    for (const week of cal.data.weeks) {
      if (week.length < 7) continue;
      const weekStartKey = week[0].date;
      const weekEndKey = week[6].date;
      const slotKey = week[weekdayIndex].date;
      for (const block of timeline.data?.blocks ?? []) {
        if (hiddenClients.has(block.clientId)) continue;
        if (blockActiveInWeek(block, weekStartKey, weekEndKey)) {
          const list = markersByDay.get(slotKey) ?? [];
          list.push(block);
          markersByDay.set(slotKey, list);
        }
      }
    }
    for (const m of timeline.data?.milestones ?? []) {
      if (hiddenClients.has(m.clientId)) continue;
      const key = m.date.slice(0, 10);
      const list = milestonesByDay.get(key) ?? [];
      list.push(m);
      milestonesByDay.set(key, list);
    }
  }

  // Distinct clients with timeline data this month — drives the client picker.
  const timelineClients = (() => {
    if (!timelineOn) return [] as { id: string; name: string }[];
    const byId = new Map<string, string>();
    for (const b of timeline.data?.blocks ?? []) byId.set(b.clientId, b.clientName);
    for (const m of timeline.data?.milestones ?? []) byId.set(m.clientId, m.clientName);
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  })();
  const visibleClientCount = timelineClients.filter((c) => !hiddenClients.has(c.id)).length;

  const monthLabel = MONTH_FORMATTER.format(new Date(Date.UTC(year, month - 1, 1)));

  // Resolve the selected day for the detail column (fall back to first
  // in-month day when the selection isn't on this grid, e.g. after navigating).
  const flatDays = cal.data?.weeks.flat() ?? [];
  const selectedDay =
    flatDays.find((d) => d.date === selectedDate) ??
    flatDays.find((d) => d.isCurrentMonth) ??
    null;

  return (
    <BackstagePanel
      number={number}
      title="TEAM CALENDAR"
      bodyClassName="space-y-4 p-4"
      action={
        <>
          {/* Portal Gantt overlay (admin / super-admin only) */}
          {isAdminOrAbove ? (
            <details className="relative mr-1">
              <summary
                title="Client timelines"
                aria-label="Client timelines"
                className={cn(
                  "flex cursor-pointer list-none items-center gap-1.5 rounded-[6px] border px-3 py-1 text-xs font-medium transition [&::-webkit-details-marker]:hidden",
                  timelineEnabled
                    ? "border-[var(--brand-300)] bg-[var(--brand-50)] text-[var(--brand-700)]"
                    : "border-[var(--border-2)] bg-white text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                )}
              >
                <CalendarDaysIcon className="h-3.5 w-3.5 text-[var(--brand-500)]" />
                <span className="hidden sm:inline">Timeline</span>
                {timelineEnabled && timelineClients.length > 0 ? (
                  <span className="rounded-full bg-[var(--brand-50)] px-1.5 text-[10px] font-semibold text-[var(--brand-700)]">
                    {visibleClientCount}/{timelineClients.length}
                  </span>
                ) : null}
              </summary>
              <div className="absolute right-0 z-20 mt-1 w-64 rounded-[8px] border border-[var(--border-2)] bg-white p-2 shadow-lg">
                <label className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-sm text-[var(--text-1)] hover:bg-[var(--surface-1)]">
                  <input type="checkbox" checked={timelineEnabled} onChange={toggleTimeline} />
                  <span className="flex-1">Show client timelines</span>
                </label>
                <p className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-[var(--text-3)]">
                  Weekly marker on
                </p>
                <div className="flex gap-1 px-2 pb-1">
                  {(["mon", "fri"] as TimelineWeekday[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => chooseWeekday(d)}
                      disabled={!timelineEnabled}
                      className={cn(
                        "flex-1 rounded-[6px] border px-2 py-1 text-xs font-medium capitalize transition disabled:opacity-40",
                        timelineWeekday === d
                          ? "border-[var(--brand-300)] bg-[var(--brand-50)] text-[var(--brand-700)]"
                          : "border-[var(--border-2)] bg-white text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                      )}
                    >
                      {d === "mon" ? "Monday" : "Friday"}
                    </button>
                  ))}
                </div>
                {/* Per-client visibility */}
                {timelineEnabled ? (
                  <div className="mt-1 border-t border-[var(--border-2)] pt-1.5">
                    <div className="flex items-center justify-between px-2 pb-1">
                      <p className="text-[11px] font-medium text-[var(--text-3)]">Clients</p>
                      {timelineClients.length > 0 ? (
                        <div className="flex items-center gap-2 text-[10px] font-medium">
                          <button
                            type="button"
                            onClick={() => setAllClientsHidden(false, timelineClients.map((c) => c.id))}
                            className="text-[var(--brand-700)] hover:underline"
                          >
                            All
                          </button>
                          <span className="text-[var(--text-4)]">·</span>
                          <button
                            type="button"
                            onClick={() => setAllClientsHidden(true, timelineClients.map((c) => c.id))}
                            className="text-[var(--text-3)] hover:underline"
                          >
                            None
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="max-h-44 overflow-y-auto">
                      {timeline.isLoading ? (
                        <p className="px-2 py-1 text-xs text-[var(--text-4)]">Loading…</p>
                      ) : timelineClients.length === 0 ? (
                        <p className="px-2 py-1 text-xs text-[var(--text-4)]">
                          No client timelines this month.
                        </p>
                      ) : (
                        timelineClients.map((c) => (
                          <label
                            key={c.id}
                            className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-sm text-[var(--text-1)] hover:bg-[var(--surface-1)]"
                          >
                            <input
                              type="checkbox"
                              checked={!hiddenClients.has(c.id)}
                              onChange={() => toggleClientVisible(c.id)}
                            />
                            <span className="flex-1 truncate">{c.name}</span>
                          </label>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}
                <p className="border-t border-[var(--border-2)] px-2 pb-1 pt-1.5 text-[11px] leading-snug text-[var(--text-4)]">
                  Pulls dated feature blocks + milestones from each client&apos;s Gantt. Admins only.
                </p>
              </div>
            </details>
          ) : null}
          {/* Holiday country toggle */}
          <details className="relative mr-1">
            <summary
              title="Public holidays"
              aria-label="Public holidays"
              className="flex cursor-pointer list-none items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-white px-3 py-1 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] [&::-webkit-details-marker]:hidden"
            >
              <GlobeAltIcon className="h-3.5 w-3.5 text-sky-500" />
              <span className="hidden sm:inline">Holidays</span>
            </summary>
            <div className="absolute right-0 z-20 mt-1 w-60 rounded-[8px] border border-[var(--border-2)] bg-white p-2 shadow-lg">
              <p className="px-2 pb-1.5 pt-1 text-[11px] font-medium text-[var(--text-3)]">
                Show holidays for
              </p>
              {holidayCountries.length === 0 ? (
                <p className="px-2 py-1 text-xs text-[var(--text-4)]">No countries configured.</p>
              ) : (
                holidayCountries.map((cc) => (
                  <label
                    key={cc}
                    className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-sm text-[var(--text-1)] hover:bg-[var(--surface-1)]"
                  >
                    <input
                      type="checkbox"
                      checked={!hiddenCountries.has(cc)}
                      onChange={() => toggleCountry(cc)}
                    />
                    <span className="flex-1 truncate">{countryName(cc)}</span>
                    <span className="text-[10px] font-medium text-[var(--text-4)]">{cc}</span>
                  </label>
                ))
              )}
            </div>
          </details>
          {/* Colleagues' Google Calendars */}
          <details className="relative mr-1">
            <summary
              title="Overlay Google Calendars"
              aria-label="Overlay Google Calendars"
              className="flex cursor-pointer list-none items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-white px-3 py-1 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] [&::-webkit-details-marker]:hidden"
            >
              <UsersIcon className="h-3.5 w-3.5 text-[var(--brand-500)]" />
              <span className="hidden sm:inline">Calendars</span>
              {selectedIds.length > 0 ? (
                <span className="rounded-full bg-[var(--brand-50)] px-1.5 text-[10px] font-semibold text-[var(--brand-700)]">
                  {selectedIds.length}
                </span>
              ) : null}
            </summary>
            <div className="absolute right-0 z-20 mt-1 max-h-72 w-64 overflow-y-auto rounded-[8px] border border-[var(--border-2)] bg-white p-2 shadow-lg">
              <p className="px-2 pb-1.5 pt-1 text-[11px] font-medium text-[var(--text-3)]">
                Overlay Google Calendars
              </p>
              {connectionMembers.length === 0 ? (
                <p className="px-2 py-1 text-xs text-[var(--text-4)]">
                  No connected calendars yet. Teammates appear here once they sign in with Google.
                </p>
              ) : (
                <CalendarPickerList
                  members={connectionMembers}
                  selected={selectedCalendars}
                  onToggle={toggleCalendar}
                />
              )}
            </div>
          </details>
        </>
      }
    >
      {/* Month label + nav + legend.
          ⚠️ The month nav lives HERE, not in the panel's `action` slot. That slot is a
          fixed 36px `.widget-header` band inside a `.widget-card`, which is
          `overflow: hidden` — so at 390px the five controls ran past the card and
          Previous/Today/Next were CLIPPED WITH NO SCROLLABLE ANCESTOR (measured: 70px,
          137px and 169px past the edge, all three fully outside). A phone user could
          not change month or return to today at all, and page overflow read 0 the whole
          time because a flex row clips rather than scrolls (CLAUDE.md §45.2).
          It cannot be fixed by wrapping the slot: the band is a fixed height, and both
          pickers in it are inline `absolute` panels rather than portalled, so an
          `overflow-x-auto` there would clip the dropdowns themselves.
          Beside the month label is also simply where month nav belongs. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-lg font-semibold text-[var(--text-1)]">{monthLabel}</h2>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => gotoMonth(prevMonth(year, month))}
              className="rounded-[6px] border border-[var(--border-2)] bg-white p-1 text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
            >
              <ChevronLeftIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setView({ year: today.getUTCFullYear(), month: today.getUTCMonth() + 1 });
                setSelectedDate(todayKey());
              }}
              className="rounded-[6px] border border-[var(--border-2)] bg-white px-3 py-1 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => gotoMonth(nextMonth(year, month))}
              className="rounded-[6px] border border-[var(--border-2)] bg-white p-1 text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
            >
              <ChevronRightIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[var(--text-3)]">
          {(Object.keys(LEAVE_COLOURS) as LeaveType[]).map((t) => (
            <span key={t} className="inline-flex items-center gap-1.5">
              <span className={cn("h-2 w-2 rounded-full", LEAVE_COLOURS[t].dot)} />
              {LEAVE_COLOURS[t].label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <GlobeAltIcon className="h-3 w-3 text-sky-500" />
            Public/religious holiday
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="text-[12px] leading-none">🌴</span>
            Out today
          </span>
          {timelineOn ? (
            <span className="inline-flex items-center gap-1.5">
              <FlagIcon className="h-3 w-3 text-[var(--brand-500)]" />
              Client milestone
            </span>
          ) : null}
        </div>
      </div>

      <div ref={gridWrap} className="relative flex flex-col gap-4">
        {/* Calendar box — weekday header + grid joined into a single bordered card, full width. */}
        <div className="min-w-0 overflow-hidden rounded-[10px] border border-[var(--border-2)]">
          {/* Weekday header */}
          <div className="grid grid-cols-7 gap-px bg-[var(--border-2)]">
            {WEEKDAYS.map((d) => (
              <div
                key={d}
                className="bg-[var(--surface-1)] px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]"
              >
                {d}
              </div>
            ))}
          </div>

          {/* Grid */}
          {cal.isLoading ? (
            <div className="grid h-[480px] place-items-center border-t border-[var(--border-2)] bg-white text-sm text-[var(--text-3)]">
              Loading…
            </div>
          ) : cal.isError ? (
            <div className="grid h-[480px] place-items-center border-t border-[var(--border-2)] bg-white text-sm text-red-600">
              {(cal.error as Error)?.message ?? "Failed to load calendar"}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-px border-t border-[var(--border-2)] bg-[var(--border-2)]">
              {flatDays.map((day, i) => (
                <DayCell
                  key={day.date}
                  day={day}
                  hiddenCountries={hiddenCountries}
                  events={eventsByDay.get(day.date) ?? []}
                  markers={markersByDay.get(day.date) ?? []}
                  milestones={milestonesByDay.get(day.date) ?? []}
                  absences={absencesByDay.get(day.date) ?? []}
                  column={i % 7}
                  isSelected={day.date === selectedDay?.date}
                  onSelect={(cell) => selectDay(day.date, i, cell)}
                />
              ))}
            </div>
          )}
        </div>

        {/* The selected day: under the grid below lg, in a panel over the calendar from lg up. */}
        {(() => {
          const detail = {
            day: selectedDay,
            hiddenCountries,
            events: selectedDay ? eventsByDay.get(selectedDay.date) ?? [] : [],
            markers: selectedDay ? markersByDay.get(selectedDay.date) ?? [] : [],
            milestones: selectedDay ? milestonesByDay.get(selectedDay.date) ?? [] : [],
            absences: selectedDay ? absencesByDay.get(selectedDay.date) ?? [] : [],
            timelineOn,
          };
          return (
            <>
              <div className="lg:hidden">
                <DayDetail {...detail} />
              </div>
              {flyover ? (
                <div
                  ref={flyoverRef}
                  role="dialog"
                  aria-label="What's on this day"
                  className="absolute z-20 hidden w-80 lg:block"
                  style={{
                    [flyover.side]: Math.max(8, flyover.inset),
                    ...(flyover.top !== undefined ? { top: flyover.top } : { bottom: flyover.bottom }),
                  }}
                >
                  <DayDetail {...detail} floating onClose={() => setFlyover(null)} />
                </div>
              ) : null}
            </>
          );
        })()}
      </div>

      {/* Footer notes */}
      <p className="text-xs text-[var(--text-4)]">
        Approved leave only. Half-days show as half-filled pills. Public/religious holidays cover{" "}
        {holidayCountries.length > 0
          ? holidayCountries.map(countryName).join(" + ")
          : "your configured countries"}{" "}
        — use the Holidays menu to show or hide each.
        {isAdminOrAbove
          ? " Use Timeline to overlay each client's current deliverable from their Gantt."
          : ""}
      </p>
    </BackstagePanel>
  );
}

function DayCell({
  day,
  hiddenCountries,
  events,
  markers,
  milestones,
  absences,
  column,
  isSelected,
  onSelect,
}: {
  day: CalendarDay;
  /** 0–6 across the week row, so a leave bar knows where its row starts and ends. */
  column: number;
  hiddenCountries: Set<string>;
  events: TeamCalendarEvent[];
  markers: CalendarTimelineBlock[];
  milestones: CalendarTimelineMilestone[];
  absences: AbsenceDTO[];
  isSelected: boolean;
  onSelect: (cell: HTMLElement) => void;
}) {
  const date = new Date(day.date + "T00:00:00Z");
  const dayNum = date.getUTCDate();
  const MAX_PILLS = 3;
  const overflow = day.leave.length > MAX_PILLS ? day.leave.length - MAX_PILLS : 0;
  const holidays = day.holidays.filter((h) => !hiddenCountries.has(h.country));
  const MAX_EVENTS = 2;
  const eventOverflow = events.length > MAX_EVENTS ? events.length - MAX_EVENTS : 0;
  const MAX_MARKERS = 2;
  const markerOverflow = markers.length > MAX_MARKERS ? markers.length - MAX_MARKERS : 0;

  return (
    <button
      type="button"
      data-calendar-day
      onClick={(e) => onSelect(e.currentTarget)}
      className={cn(
        "flex min-h-[100px] w-full cursor-pointer flex-col items-start bg-white p-1.5 text-left align-top transition hover:bg-[var(--surface-1)]",
        !day.isCurrentMonth && "bg-[var(--surface-1)]",
        day.isWeekend && day.isCurrentMonth && "bg-[var(--surface-canvas)]",
        isSelected && "ring-2 ring-inset ring-[var(--brand-500)]",
      )}
    >
      <div className="flex w-full items-center justify-between">
        <span
          className={cn(
            "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium",
            day.isToday
              ? "bg-[var(--brand-600)] text-white"
              : day.isCurrentMonth
                ? "text-[var(--text-1)]"
                : "text-[var(--text-4)]",
          )}
        >
          {dayNum}
        </span>
        {holidays.length > 0 ? (
          <span
            className="inline-flex items-center gap-0.5 truncate rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700"
            title={holidays.map((h) => `${h.country}: ${h.name}`).join(" · ")}
          >
            <GlobeAltIcon className="h-3 w-3 shrink-0" />
            {Array.from(new Set(holidays.map((h) => h.country))).join(" ")}
          </span>
        ) : null}
      </div>

      {/* Holiday names (first one) */}
      {holidays.length > 0 ? (
        <p
          className="mt-1 truncate text-[10px] text-sky-700"
          title={holidays.map((h) => h.name).join(" · ")}
        >
          {holidays[0].name}
          {holidays.length > 1 ? ` +${holidays.length - 1}` : ""}
        </p>
      ) : null}

      {/* Client timeline markers (feature blocks active this week) */}
      {markers.length > 0 ? (
        <div className="mt-1 space-y-0.5">
          {markers.slice(0, MAX_MARKERS).map((b) => {
            const tone = blockTone(b.color);
            return (
              <div
                key={b.id}
                className={cn(
                  "flex items-center gap-1 truncate rounded-[4px] border px-1 py-0.5 text-[10px] font-medium",
                  tone.pill,
                )}
                title={`${b.clientName} · ${b.name} · ${b.progress}% complete`}
              >
                <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tone.dot)} />
                <span className="truncate">
                  {b.clientName}: {b.name}
                </span>
              </div>
            );
          })}
          {markerOverflow > 0 ? (
            <p className="px-1 text-[10px] text-[var(--text-4)]">+{markerOverflow} more</p>
          ) : null}
        </div>
      ) : null}

      {/* Milestones (single-date) */}
      {milestones.length > 0 ? (
        <div className="mt-1 space-y-0.5">
          {milestones.map((m) => (
            <div
              key={m.id}
              className="flex items-center gap-1 truncate text-[10px] font-medium text-[var(--brand-700)]"
              title={`${m.clientName} · ${m.name}`}
            >
              <FlagIcon className="h-3 w-3 shrink-0" />
              <span className="truncate">{m.name}</span>
            </div>
          ))}
        </div>
      ) : null}

      {/* Absences (out today) */}
      {absences.length > 0 ? (
        <div className="mt-1 space-y-0.5">
          {absences.slice(0, 3).map((a) => {
            const meta = absenceMeta(a.kind);
            return (
              <div
                key={a.id}
                className={cn(
                  "flex items-center gap-1 truncate rounded-[4px] border px-1 py-0.5 text-[10px] font-medium",
                  meta.pill,
                )}
                title={`${a.userName} · ${meta.label}${a.note ? ` · ${a.note}` : ""}`}
              >
                <span className="shrink-0 text-[10px] leading-none">{meta.emoji}</span>
                <span className="truncate">{a.userName.split(" ")[0]}</span>
              </div>
            );
          })}
          {absences.length > 3 ? (
            <p className="px-1 text-[10px] text-[var(--text-4)]">+{absences.length - 3} more</p>
          ) : null}
        </div>
      ) : null}

      {/* Leave pills */}
      <div className="mt-1 w-full space-y-0.5">
        {day.leave.slice(0, MAX_PILLS).map((bar) => (
          <LeavePill key={bar.leaveRequestId + bar.userId} bar={bar} rowStart={column === 0} rowEnd={column === 6} />
        ))}
        {overflow > 0 ? (
          <p className="px-1 text-[10px] text-[var(--text-4)]">+{overflow} more</p>
        ) : null}
      </div>

      {/* Google Calendar events (selected colleagues) */}
      {events.length > 0 ? (
        <div className="mt-1 space-y-0.5">
          {events.slice(0, MAX_EVENTS).map((ev) => (
            <div
              key={ev.id}
              className="flex items-center gap-1 truncate text-[10px] text-[var(--text-2)]"
              title={`${ev.userName} · ${ev.summary} · ${eventTime(ev)}`}
            >
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", memberDot(ev.userId))} />
              <span className="truncate">{ev.summary}</span>
            </div>
          ))}
          {eventOverflow > 0 ? (
            <p className="px-1 text-[10px] text-[var(--text-4)]">+{eventOverflow} more</p>
          ) : null}
        </div>
      ) : null}
    </button>
  );
}

/**
 * One day of a leave bar. A stretch of leave reads as one bar across the week: a day that carries on
 * into the next reaches over the cell's padding and the 1px grid line, and only the first day (or the
 * first day of a week row) carries the name, so the bar isn't the same chip broken into pieces.
 */
function LeavePill({ bar, rowStart, rowEnd }: { bar: CalendarLeaveBar; rowStart: boolean; rowEnd: boolean }) {
  const c = LEAVE_COLOURS[bar.type];
  const initial = bar.userName.charAt(0).toUpperCase();
  const joinsLeft = !bar.isStartOfLeave && !rowStart;
  const joinsRight = !bar.isEndOfLeave && !rowEnd;
  const labelled = !joinsLeft;
  return (
    <div
      className={cn(
        "flex h-[20px] items-center gap-1 truncate border px-1.5 text-[10px] font-medium",
        c.bar,
        joinsLeft ? "-ml-[7px] rounded-l-none border-l-0" : "rounded-l-full",
        joinsRight ? "-mr-[7px] rounded-r-none border-r-0" : "rounded-r-full",
        bar.isHalfDayHere && "opacity-70",
      )}
      title={`${bar.userName} · ${c.label.toLowerCase()}${bar.isHalfDayHere ? " (½ day)" : ""}`}
    >
      {labelled ? (
        <>
          <span className={cn("inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white", c.dot)}>
            {initial}
          </span>
          <span className="truncate">{bar.userName.split(" ")[0]}</span>
        </>
      ) : (
        <span className="sr-only">{bar.userName}</span>
      )}
      {bar.isHalfDayHere ? <span className="ml-auto">½</span> : null}
    </div>
  );
}

type FlyoverPlace = { side: "left" | "right"; inset: number; top?: number; bottom?: number };

// Everything happening on the selected day: under the grid on a phone, over it on a wide screen.
function DayDetail({
  day,
  hiddenCountries,
  events,
  markers,
  milestones,
  absences,
  timelineOn,
  floating = false,
  onClose,
}: {
  day: CalendarDay | null;
  hiddenCountries: Set<string>;
  events: TeamCalendarEvent[];
  markers: CalendarTimelineBlock[];
  milestones: CalendarTimelineMilestone[];
  absences: AbsenceDTO[];
  timelineOn: boolean;
  /** Over the calendar (lg+): raised, scrolls inside itself, and has a close button. */
  floating?: boolean;
  onClose?: () => void;
}) {
  const shell = cn(
    "rounded-[10px] border border-[var(--border-2)] bg-white p-4",
    floating && "max-h-[min(70vh,560px)] overflow-y-auto shadow-[var(--shadow-lg)]",
  );
  if (!day) {
    return (
      <div className={shell}>
        <p className="text-sm text-[var(--text-3)]">Select a day to see what&apos;s on.</p>
      </div>
    );
  }

  const heading = DAY_HEADING_FORMATTER.format(new Date(day.date + "T00:00:00Z"));
  const holidays = day.holidays.filter((h) => !hiddenCountries.has(h.country));
  const isEmpty =
    holidays.length === 0 &&
    day.leave.length === 0 &&
    events.length === 0 &&
    absences.length === 0 &&
    (!timelineOn || (markers.length === 0 && milestones.length === 0));

  return (
    <div className={cn("space-y-4", shell)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--text-1)]">{heading}</h3>
        <div className="flex shrink-0 items-center gap-1.5">
          {day.isToday ? (
            <span className="rounded-full bg-[var(--brand-50)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--brand-700)]">
              Today
            </span>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid h-6 w-6 place-items-center rounded-md text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
            >
              <XMarkIcon aria-hidden className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {isEmpty ? (
        <p className="text-sm text-[var(--text-3)]">Nothing scheduled.</p>
      ) : null}

      {/* Out today (absences) */}
      {absences.length > 0 ? (
        <div className="space-y-1.5">
          <p className="widget-data-label">Out today</p>
          {absences.map((a) => {
            const meta = absenceMeta(a.kind);
            return (
              <div key={a.id} className="text-xs">
                <div className="flex items-center gap-1.5 text-[var(--text-1)]">
                  <span className="shrink-0 text-sm leading-none">{meta.emoji}</span>
                  <span className="truncate font-medium">{a.userName}</span>
                  <span className="ml-auto truncate text-[10px] text-[var(--text-3)]">
                    {meta.label}
                    {a.note ? ` · ${a.note}` : ""}
                  </span>
                </div>
                {a.coverActive && a.coverUserName ? (
                  <p className="mt-0.5 truncate pl-[22px] text-[10px] text-[var(--brand-700)]">
                    ↳ {a.coverUserName} covering {a.coverClientName}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Deliverables (timeline blocks active this week) */}
      {timelineOn && markers.length > 0 ? (
        <div className="space-y-1.5">
          <p className="widget-data-label">Deliverables this week</p>
          {markers.map((b) => {
            const tone = blockTone(b.color);
            return (
              <div key={b.id} className="rounded-[6px] border border-[var(--border-2)] p-2">
                <div className="flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", tone.dot)} />
                  <span className="truncate text-xs font-semibold text-[var(--text-1)]">
                    {b.clientName}
                  </span>
                  <span className="ml-auto text-[10px] font-medium text-[var(--text-3)]">
                    {b.progress}%
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[var(--text-2)]">{b.name}</p>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--surface-2)]">
                  <div className={cn("h-full rounded-full", tone.dot)} style={{ width: `${b.progress}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Milestones */}
      {timelineOn && milestones.length > 0 ? (
        <div className="space-y-1.5">
          <p className="widget-data-label">Milestones</p>
          {milestones.map((m) => (
            <div key={m.id} className="flex items-center gap-1.5 text-xs text-[var(--text-1)]">
              <FlagIcon className="h-3.5 w-3.5 shrink-0 text-[var(--brand-500)]" />
              <span className="truncate font-medium">{m.name}</span>
              <span className="ml-auto truncate text-[10px] text-[var(--text-3)]">{m.clientName}</span>
            </div>
          ))}
        </div>
      ) : null}

      {/* Holidays */}
      {holidays.length > 0 ? (
        <div className="space-y-1.5">
          <p className="widget-data-label">Holidays</p>
          {holidays.map((h, i) => (
            <div key={`${h.country}-${i}`} className="flex items-center gap-1.5 text-xs text-sky-700">
              <GlobeAltIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{h.name}</span>
              <span className="ml-auto text-[10px] font-medium text-[var(--text-4)]">{h.country}</span>
            </div>
          ))}
        </div>
      ) : null}

      {/* On leave */}
      {day.leave.length > 0 ? (
        <div className="space-y-1.5">
          <p className="widget-data-label">On leave</p>
          {day.leave.map((bar) => {
            const c = LEAVE_COLOURS[bar.type];
            return (
              <div
                key={bar.leaveRequestId + bar.userId}
                className="flex items-center gap-1.5 text-xs text-[var(--text-1)]"
              >
                <span className={cn("h-2 w-2 shrink-0 rounded-full", c.dot)} />
                <span className="truncate font-medium">{bar.userName}</span>
                <span className="ml-auto text-[10px] text-[var(--text-3)]">
                  {c.label}
                  {bar.isHalfDayHere ? " · ½ day" : ""}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Meetings (overlaid Google Calendars) */}
      {events.length > 0 ? (
        <div className="space-y-1.5">
          <p className="widget-data-label">Meetings</p>
          {events.map((ev) => (
            <div key={ev.id} className="flex items-center gap-1.5 text-xs text-[var(--text-1)]">
              <span className={cn("h-2 w-2 shrink-0 rounded-full", memberDot(ev.userId))} />
              <span className="truncate">{ev.summary}</span>
              {ev.meetLink ? (
                <a
                  href={ev.meetLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto shrink-0 font-medium text-[var(--brand-700)] hover:underline"
                >
                  Join →
                </a>
              ) : null}
              <span
                className={cn(
                  "shrink-0 text-[10px] text-[var(--text-3)]",
                  ev.meetLink ? "" : "ml-auto",
                )}
              >
                {eventTime(ev)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The Calendars picker (§405): employees first, then contractors, developers and anyone with no
 * Staff record under their own heading, folded away unless one of them is already overlaid. The
 * groups come from `splitCalendarPicker` (src/lib/backstage/calendar-picker.ts).
 */
function CalendarPickerList({
  members,
  selected,
  onToggle,
}: {
  members: CalendarConnectionMember[];
  selected: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { grouped, employees, others } = splitCalendarPicker(members);
  const row = (m: CalendarConnectionMember) => (
    <label
      key={m.id}
      className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-sm text-[var(--text-1)] hover:bg-[var(--surface-1)]"
    >
      <input type="checkbox" checked={selected.has(m.id)} onChange={() => onToggle(m.id)} />
      <span className={cn("h-2 w-2 shrink-0 rounded-full", memberDot(m.id))} />
      <span className="flex-1 truncate">
        {m.name}
        {m.isSelf ? " (me)" : ""}
      </span>
    </label>
  );
  if (!grouped) return <>{members.map(row)}</>;
  const othersOn = others.filter((m) => selected.has(m.id)).length;
  return (
    <>
      <p className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-4)]">
        Employees
      </p>
      {employees.map(row)}
      {others.length > 0 ? (
        <details open={othersOn > 0} className="group mt-1 border-t border-[var(--border-1)] pt-1">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-4)] hover:bg-[var(--surface-1)] [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="h-3 w-3 transition group-open:rotate-90" />
            <span className="flex-1">Contractors and others</span>
            <span className="font-medium normal-case tracking-normal">
              {othersOn > 0 ? `${othersOn} on · ` : ""}
              {others.length}
            </span>
          </summary>
          {others.map(row)}
        </details>
      ) : null}
    </>
  );
}
