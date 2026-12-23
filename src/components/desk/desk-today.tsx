"use client";

import Link from "next/link";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { useAccount } from "@/hooks/use-account";
import { usePermissions } from "@/hooks/use-permissions";
import { useMyDay, useTaskAttention } from "@/hooks/use-tasks";
import { useDeskCalendar } from "@/hooks/use-desk";
import { cn } from "@/lib/format";
import type { CalendarEvent } from "@/lib/api";
import { EditorialRow, DeskTaskRow, DeskEmpty, DeskSkeleton } from "./desk-shared";
import { WorldClocks, HQ_TZ, TEAM_TZ } from "./desk-time";
import { DeskNeedsYou } from "./desk-needs-you";
import { DeskBroadcast } from "./desk-broadcast";
import { PurgeReviewBanner } from "./desk-purge-review";
import { BriefPeek } from "@/components/brief/brief-peek";

type Counterpart = { tz: string; label: string };

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/**
 * TODAY tab — a focus tray (Dec 2026 redesign): "the one thing to push today + what's
 * waiting on you". Two pillars under a slim masthead; everything else moved off (the
 * team globe/holidays live on the TEAM tab, the agenda on MEETINGS, your full list in
 * My work, cash flow in Money).
 */
export function DeskToday() {
  const account = useAccount();
  const { isAdminOrAbove } = usePermissions();
  const showStandup = !isAdminOrAbove; // devs/staff push standups; admins & super-admins don't
  const myDay = useMyDay();
  const attention = useTaskAttention({ mine: true });
  const calendar = useDeskCalendar();

  const now = new Date();
  const firstName = (account.data?.name ?? "").trim().split(" ")[0] || "there";
  const dateStr = now
    .toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" })
    .toUpperCase();
  // Mobile: numeric date so it stays on one line beside the world clocks.
  const dateStrNumeric = now.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  // The "other hub" for the clocks: admins/super-admins see Islamabad; devs/staff see Manchester.
  const counterpart: Counterpart = isAdminOrAbove
    ? { tz: TEAM_TZ, label: "Islamabad" }
    : { tz: HQ_TZ, label: "Manchester" };

  const amPushed = Boolean(myDay.data?.update.amPushedAt);
  const pmPushed = Boolean(myDay.data?.update.pmPushedAt);
  // The one thing to push: in-progress first, else the next thing up.
  const focus = myDay.data?.doing[0] ?? myDay.data?.upcoming[0] ?? null;

  const todaysEvents = (calendar.data?.events ?? []).filter(
    (ev) => ev.start && new Date(ev.start).toDateString() === now.toDateString(),
  );

  const overdueCount = attention.data?.overdueCount ?? 0;
  const doingCount = attention.data?.doingCount ?? 0;
  const dueSoonCount = attention.data?.dueSoonCount ?? 0;
  const doneToday = myDay.data?.done.length ?? 0;

  return (
    <div>
      {/* Workspace-wide broadcast: everyone sees an active one; admins post or replace it. */}
      <DeskBroadcast />

      {/* The Monday Brief — peeks from the top of the desk; opens the full page. */}
      <BriefPeek />

      {/* Masthead */}
      <div className="mb-2">
        <div className="flex items-center justify-between gap-3">
          <span
            className="shrink-0 whitespace-nowrap text-[11px] uppercase tracking-[1.6px] text-[var(--text-4)]"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            <span className="sm:hidden">{dateStrNumeric}</span>
            <span className="hidden sm:inline">{dateStr}</span>
          </span>
          <WorldClocks counterpartTz={counterpart.tz} counterpartLabel={counterpart.label} />
        </div>
        <h2
          className="mt-3 text-[40px] leading-[1.05] tracking-[-0.01em] text-[var(--text-1)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {greeting(now.getHours())},{" "}
          <span style={{ fontStyle: "italic" }} className="text-[var(--brand-700)]">
            {firstName}
          </span>
          .
        </h2>
      </div>

      {/* Retention purge review — admins only, shown when there are cold archives past their window. */}
      <PurgeReviewBanner enabled={isAdminOrAbove} />

      {/* ① Push today — the one thing to move forward (in-progress first, else next up).
          No stamp here: the big blue seal dangled over an empty left column (the void Dan
          flagged). The numbers strip and the empty state already route to My work. */}
      <EditorialRow title="Push today" caption="The one thing to move forward.">
        {showStandup ? (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <StandupPill label="AM standup" done={amPushed} />
            <StandupPill label="PM standup" done={pmPushed} />
          </div>
        ) : null}

        {myDay.isPending ? (
          <DeskSkeleton />
        ) : focus ? (
          <DeskTaskRow task={focus} />
        ) : (
          <DeskEmpty>Nothing pressing — jot one with the clipboard, or open My work.</DeskEmpty>
        )}

        {/* Thin numbers strip (replaces the four stat cards); taps through to My work. */}
        <NumbersStrip overdue={overdueCount} dueSoon={dueSoonCount} doing={doingCount} done={doneToday} />

        {/* One line for the next meeting; the full agenda lives on the Meetings tab. */}
        <NextUp
          events={todaysEvents}
          now={now}
          pending={calendar.isPending}
          connected={calendar.data?.connected}
        />
      </EditorialRow>

      {/* ② Waiting on you — the one inbox: Slack @mentions, lead follow-ups, flagged /desk items. */}
      <DeskNeedsYou />
    </div>
  );
}

function NumbersStrip({
  overdue,
  dueSoon,
  doing,
  done,
}: {
  overdue: number;
  dueSoon: number;
  doing: number;
  done: number;
}) {
  const parts: { label: string; danger?: boolean; good?: boolean }[] = [
    { label: `${overdue} overdue`, danger: overdue > 0 },
    { label: `${dueSoon} due soon` },
    { label: `${doing} doing` },
    { label: `${done} done today`, good: done > 0 },
  ];
  return (
    <Link
      href="/app/my-work"
      className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.8px] text-[var(--text-4)] transition hover:text-[var(--text-2)]"
      style={{ fontFamily: "var(--font-mono)" }}
    >
      {parts.map((p, i) => (
        <span key={p.label} className="flex items-center gap-2">
          {i > 0 ? <span className="text-[var(--border-1)]">·</span> : null}
          <span
            className={cn(
              p.danger ? "text-[var(--danger-500)]" : p.good ? "text-[var(--success-text)]" : "",
            )}
          >
            {p.label}
          </span>
        </span>
      ))}
    </Link>
  );
}

function NextUp({
  events,
  now,
  pending,
  connected,
}: {
  events: CalendarEvent[];
  now: Date;
  pending: boolean;
  connected?: boolean;
}) {
  // Stay quiet while loading or when Google isn't connected (the Meetings tab handles that).
  if (pending || connected === false) return null;
  const next = events.find((e) => new Date(e.start) >= now) ?? null;
  return (
    <p className="mt-4 text-xs text-[var(--text-4)]">
      {next ? (
        <>
          <span className="uppercase tracking-[0.8px]" style={{ fontFamily: "var(--font-mono)" }}>
            Next up · {fmtAgendaTime(new Date(next.start))}
          </span>{" "}
          <span className="text-[var(--text-2)]">{next.summary}</span>
          {next.meetLink ? (
            <>
              {" · "}
              <a
                href={next.meetLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[var(--brand-700)] hover:underline"
              >
                Join →
              </a>
            </>
          ) : null}
        </>
      ) : (
        "No meetings today — clear runway."
      )}
    </p>
  );
}

function StandupPill({ label, done }: { label: string; done: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
        done
          ? "border-[var(--border-2)] bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
          : "border-dashed border-[var(--border-2)] text-[var(--text-4)]",
      )}
    >
      {done ? <CheckCircleIcon className="h-3.5 w-3.5" /> : null}
      {label}
      {done ? " pushed" : " pending"}
    </span>
  );
}

/** "9:15a" compact time label. */
function fmtAgendaTime(d: Date): string {
  return d
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .replace(" AM", "a")
    .replace(" PM", "p");
}
