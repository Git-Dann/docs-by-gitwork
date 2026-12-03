"use client";

/**
 * Meetings — what was agreed in each call, for the client.
 *
 * Only meetings someone chose to share are in `meetings.meetings` (the server never loads
 * the others into the DTO). For Gitwork the section adds a picker listing every meeting
 * Scribe has notes for, each with a share switch, and says plainly that nothing is shared
 * until it is switched on.
 */

import { useState } from "react";
import { CheckBadgeIcon, CheckCircleIcon } from "@heroicons/react/24/solid";
import { ChevronDownIcon, ClipboardDocumentListIcon, VideoCameraIcon } from "@heroicons/react/24/outline";
import { groupByOwner, makePeopleResolver, meetingSeries, SERIES_TONE_CLASS, type MeetingSeries, type PersonInfo } from "@/lib/meeting-insights";
import { ActionProgress, DateTile, MeetingStat, OwnerActionGroups, PeopleStack, SeriesChip, type MeetingClient } from "@/components/clients/meetings/meeting-bits";
import { MONO, SERIF } from "@/components/analytics/analytics-widgets";
import { Markdown } from "@/lib/markdown";
import type { WikiMeeting, WikiMeetingAction, WikiMeetingsSection } from "@/server/wiki-meetings";
import { useSetWikiMeetingShared, useWikiShareableMeetings } from "@/hooks/use-wiki";

export function meetingDate(iso: string | null): string {
  if (!iso) return "Date not recorded";
  return new Date(iso).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Open actions across the shared meetings — the number the dashboard card leads with. */
export function openActionCount(meetings: WikiMeeting[]): number {
  return meetings.reduce((n, m) => n + m.actions.filter((a) => !a.done).length, 0);
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <p
      className="mb-1.5 text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]"
      style={{ fontFamily: MONO }}
    >
      {children}
    </p>
  );
}

function ActionLine({ a, meta }: { a: WikiMeetingAction; meta?: string }) {
  return (
    <span className="flex gap-2 text-[13px]">
      {a.done ? (
        <CheckCircleIcon className="mt-px h-4 w-4 shrink-0 text-[var(--success-500)]" aria-label="Done" />
      ) : (
        <span aria-label="Open" className="mt-[3px] h-3 w-3 shrink-0 rounded-full border-2 border-[var(--border-2)]" />
      )}
      <span className="min-w-0">
        <span className={`break-words ${a.done ? "text-[var(--text-4)] line-through" : "text-[var(--text-2)]"}`}>{a.title}</span>
        {meta ? (
          <span className="ml-1.5 text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
            {meta}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** What the call notes need to draw people: who resolves to whom, and the client's logo. */
interface PeopleCtx {
  resolve: (name: string) => PersonInfo;
  client: MeetingClient | null;
}

/** A small heading for a part of a call card: a tinted icon, the label and a count. */
function PartHeading({ icon: Icon, tone, label, count }: { icon: React.ComponentType<{ className?: string }>; tone: "violet" | "amber"; label: string; count: number }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <span className={`inline-flex h-6 w-6 items-center justify-center rounded-[6px] border ${SERIES_TONE_CLASS[tone].chip}`}>
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className="text-[13px] font-semibold text-[var(--text-1)]">{label}</span>
      <span className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>{count}</span>
    </div>
  );
}

function MeetingCard({
  meeting,
  n,
  series,
  open,
  onToggle,
  people,
}: {
  meeting: WikiMeeting;
  n: number;
  series: MeetingSeries | null;
  open: boolean;
  onToggle: () => void;
  people: PeopleCtx;
}) {
  const openCount = meeting.actions.filter((a) => !a.done).length;
  const doneCount = meeting.actions.length - openCount;
  const groups = groupByOwner(meeting.actions);
  const owners = groups.filter((g) => g.owner).map((g) => people.resolve(g.owner!));
  const bodyId = `meeting-${meeting.id}`;
  return (
    <section className="widget-card relative">
      {series ? <span aria-hidden className={`absolute inset-y-0 left-0 w-[3px] ${SERIES_TONE_CLASS[series.tone].stripe}`} /> : null}
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">{String(n).padStart(2, "0")}</span>
          {" // CALL NOTES"}
        </span>
        {meeting.actions.length > 0 ? (
          <span className="widget-header__status shrink-0" style={{ fontFamily: MONO }}>
            {openCount === 0 ? "ALL ACTIONS DONE" : `${openCount} OPEN`}
          </span>
        ) : null}
      </div>
      {/* The head is the toggle: the newest call opens, older ones read as one line each. */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full items-start gap-4 px-5 py-4 text-left"
      >
        <DateTile iso={meeting.startedAt} />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[20px] leading-snug text-[var(--text-1)]" style={{ fontFamily: SERIF, fontWeight: 600 }}>
            {meeting.title}
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {series ? <SeriesChip series={series} /> : null}
            {meeting.decisions.length > 0 ? (
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${SERIES_TONE_CLASS.violet.chip}`}>
                <CheckBadgeIcon className="h-3 w-3" />
                {meeting.decisions.length} decision{meeting.decisions.length === 1 ? "" : "s"}
              </span>
            ) : null}
            {meeting.actions.length > 0 ? (
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${SERIES_TONE_CLASS.amber.chip}`}>
                <ClipboardDocumentListIcon className="h-3 w-3" />
                {meeting.actions.length} action{meeting.actions.length === 1 ? "" : "s"}
              </span>
            ) : null}
            {owners.length > 0 ? <PeopleStack people={owners} client={people.client} max={5} size={22} /> : null}
          </div>
          <ActionProgress done={doneCount} total={meeting.actions.length} className="mt-3 max-w-[360px]" />
        </div>
        <ChevronDownIcon className={`mt-1.5 h-4 w-4 shrink-0 text-[var(--text-4)] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div id={bodyId} className="space-y-5 px-5 pb-5">
          {meeting.summary ? (
            <div className="rounded-[8px] border-l-[3px] border-[var(--brand-500)] bg-[var(--surface-1)] px-4 py-3">
              <Markdown compact className="space-y-3 text-[14px] leading-relaxed text-[var(--text-1)]">
                {meeting.summary}
              </Markdown>
            </div>
          ) : null}
          {(meeting.decisions.length > 0 || meeting.actions.length > 0) && (
            <div className="grid gap-5 md:grid-cols-2">
              {meeting.decisions.length > 0 ? (
                <div className="min-w-0">
                  <PartHeading icon={CheckBadgeIcon} tone="violet" label="What we decided" count={meeting.decisions.length} />
                  <ol className="space-y-2">
                    {meeting.decisions.map((d, i) => (
                      <li key={i} className="flex gap-3 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2.5">
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold ${SERIES_TONE_CLASS.violet.chip}`}
                          style={{ fontFamily: MONO }}
                        >
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <span className="min-w-0 break-words pt-0.5 text-[13px] leading-snug text-[var(--text-1)]">{d}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
              {meeting.actions.length > 0 ? (
                <div className="min-w-0">
                  <PartHeading icon={ClipboardDocumentListIcon} tone="amber" label="Who's doing what" count={meeting.actions.length} />
                  <OwnerActionGroups
                    compact
                    groups={groups}
                    resolve={people.resolve}
                    client={people.client}
                    renderItem={(a) => <ActionLine a={a} />}
                  />
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The overview above the calls (§195): what the calls add up to, and who has what to do. Open
 * actions from every shared call, grouped by owner, so the client sees their own list first
 * rather than hunting through each call.
 */
function MeetingsOverview({ meetings, n, people }: { meetings: WikiMeeting[]; n: number; people: PeopleCtx }) {
  const open = meetings.flatMap((m) =>
    m.actions.filter((a) => !a.done).map((a) => ({ ...a, from: meetingDate(m.startedAt) })),
  );
  // Which call an action came from only helps when there's more than one.
  const showFrom = meetings.length > 1;
  const decisions = meetings.reduce((t, m) => t + m.decisions.length, 0);
  const done = meetings.reduce((t, m) => t + m.actions.filter((a) => a.done).length, 0);
  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">{String(n).padStart(2, "0")}</span>
          {" // WHAT OUR CALLS ADD UP TO"}
        </span>
      </div>
      <div className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <MeetingStat icon={VideoCameraIcon} tone="blue" label="Calls" value={meetings.length} />
          <MeetingStat icon={CheckBadgeIcon} tone="violet" label="Decisions" value={decisions} />
          <MeetingStat icon={ClipboardDocumentListIcon} tone="amber" label="To do" value={open.length} hint="Actions still open" />
          <MeetingStat icon={CheckCircleIcon} tone="emerald" label="Done" value={done} hint="Actions done" />
        </div>
        <div>
          <Label>Who&apos;s doing what</Label>
          {open.length === 0 ? (
            <p className="text-[13px] text-[var(--text-4)]">Every action from our calls is done.</p>
          ) : (
            <OwnerActionGroups grid groups={groupByOwner(open)} resolve={people.resolve} client={people.client} renderItem={(a) => <ActionLine a={a} meta={showFrom ? a.from : undefined} />} />
          )}
        </div>
      </div>
    </section>
  );
}

export function WikiMeetingsSectionView({
  meetings,
  slug,
  editable = false,
  team = [],
  clientName = null,
  clientLogoUrl = null,
}: {
  meetings: WikiMeetingsSection;
  slug?: string;
  editable?: boolean;
  /** The wiki's team (delivery + product leads), so owners get their photos and Gitwork side. */
  team?: Array<{ name: string; avatarUrl: string | null; bio?: string | null }>;
  clientName?: string | null;
  clientLogoUrl?: string | null;
}) {
  // Owners in the notes, as people (§195): a name on the team gets their photo; "Priya (Northwind)"
  // gets the client's logo. Anyone else stays plain rather than being guessed onto a side.
  const resolver = makePeopleResolver({
    team: team.map((t) => ({ name: t.name, src: t.avatarUrl, role: t.bio?.trim() || "Gitwork" })),
    homeDomain: null,
    clientName,
    unknownIsClient: false,
  });
  const people: PeopleCtx = {
    resolve: resolver.byName,
    client: clientName ? { name: clientName, logoUrl: clientLogoUrl } : null,
  };
  // The team's share picker is card 01 when it is shown, so the rest number on from it.
  const first = editable && slug ? 2 : 1;
  const list = meetings.meetings;
  const { series, seriesById } = meetingSeries(list);
  const [filter, setFilter] = useState<string | null>(null);
  const active = series.find((s) => s.key === filter) ?? null;
  const shown = active ? list.filter((m) => seriesById.get(m.id)?.key === active.key) : list;
  // The newest call starts open; the rest are a line each until someone opens them.
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(list[0] ? [list[0].id] : []));
  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const cardsFrom = first + 1;

  return (
    <div className="space-y-4">
      {editable && slug ? <SharePicker slug={slug} /> : null}
      {list.length === 0 ? (
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label" style={{ fontFamily: MONO }}>
              <span className="widget-header__label--number">{String(first).padStart(2, "0")}</span>
              {" // MEETINGS"}
            </span>
          </div>
          <p className="p-8 text-center text-sm text-[var(--text-4)]">
            {editable
              ? "No meetings are shared yet. Switch one on above to show it here."
              : "Notes from our calls will appear here."}
          </p>
        </section>
      ) : (
        <>
          <MeetingsOverview meetings={list} n={first} people={people} />
          {series.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by series">
              <button
                type="button"
                onClick={() => setFilter(null)}
                aria-pressed={!active}
                className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                  !active
                    ? "border-[var(--text-1)] bg-[var(--text-1)] text-[var(--surface-0)]"
                    : "border-[var(--border-2)] text-[var(--text-3)] hover:text-[var(--text-1)]"
                }`}
              >
                All calls · {list.length}
              </button>
              {series.map((s) => {
                const on = active?.key === s.key;
                const tone = SERIES_TONE_CLASS[s.tone];
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setFilter(on ? null : s.key)}
                    aria-pressed={on}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                      on ? tone.chip : "border-[var(--border-2)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                    }`}
                  >
                    <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.stripe}`} />
                    <span className="min-w-0 truncate">{s.label}</span>
                    <span className="shrink-0 text-[10px] opacity-70" style={{ fontFamily: MONO }}>
                      {s.cadence ?? `${s.count} CALLS`}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {shown.map((m, i) => (
            <MeetingCard
              key={m.id}
              meeting={m}
              n={i + cardsFrom}
              series={seriesById.get(m.id) ?? null}
              open={openIds.has(m.id)}
              onToggle={() => toggle(m.id)}
              people={people}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** Gitwork only: every meeting with notes, each with a share switch. */
function SharePicker({ slug }: { slug: string }) {
  const list = useWikiShareableMeetings(slug, true);
  const share = useSetWikiMeetingShared(slug);
  const rows = list.data?.meetings ?? [];

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          <span className="widget-header__label--number">01</span>
          {" // SHARE WITH CLIENT"}
        </span>
        <span className="widget-header__status shrink-0" style={{ fontFamily: MONO }}>
          GITWORK ONLY
        </span>
      </div>
      <div className="p-5">
        <p className="mb-3 text-[13px] text-[var(--text-3)]">
          Nothing is shared until you switch it on. A shared meeting shows its title, date,
          summary, decisions and actions — never the transcript or who attended.
        </p>
        {list.isLoading ? (
          <p className="text-[13px] text-[var(--text-4)]">Loading meetings…</p>
        ) : rows.length === 0 ? (
          <p className="text-[13px] text-[var(--text-4)]">
            No meetings with notes for this client yet. Scribe adds them from Portal.
          </p>
        ) : (
          <ul className="max-h-[320px] divide-y divide-[var(--border-1)] overflow-y-auto rounded-[8px] border border-[var(--border-1)]">
            {rows.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-[var(--text-1)]" title={m.title}>
                    {m.title}
                  </p>
                  <p className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                    {meetingDate(m.startedAt)}
                  </p>
                </div>
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[12px] text-[var(--text-3)]">
                  <input
                    type="checkbox"
                    checked={m.shared}
                    disabled={share.isPending}
                    onChange={(e) => share.mutate({ meetingId: m.id, shared: e.target.checked })}
                    className="h-4 w-4 accent-[var(--brand-600)]"
                  />
                  {m.shared ? "Shared" : "Share"}
                </label>
              </li>
            ))}
          </ul>
        )}
        {share.isError ? (
          <p className="mt-2 text-[13px] text-[var(--danger-500)]">Could not update. Try again.</p>
        ) : null}
      </div>
    </section>
  );
}
