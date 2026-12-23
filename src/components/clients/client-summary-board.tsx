"use client";

/**
 * The client summary board — one card per client, for reading the whole portfolio in
 * one pass.
 *
 * Built for SCANNING, which drives three decisions:
 *
 *   - Worst first. A board that is mostly fine puts its exceptions at the top, so the
 *     answer to "who needs me" is the first thing read rather than something found.
 *   - Colour only where it means something. If every card carries a tint, none of them
 *     signals anything (§42.7's lesson about a status that appears on every row).
 *   - The hand-written note shows its age. It sits beside figures that updated this
 *     morning, and undated prose reads as current forever.
 */

import { useEffect, useState } from "react";
import { MONO, SERIF } from "@/components/analytics/analytics-widgets";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useClientSummaryBoard, useUpdateClientSummary } from "@/hooks/use-client-summary";
import { NOTE_STALE_DAYS, type SummaryCard } from "@/lib/client-summary";


function Figure({ value, label, muted }: { value: number; label: string; muted?: boolean }) {
  return (
    <div>
      <p
        className={`text-[18px] leading-none tabular-nums ${muted ? "text-[var(--text-4)]" : "text-[var(--text-1)]"}`}
        style={{ fontFamily: MONO }}
      >
        {value}
      </p>
      <p
        className="mt-1 text-[10px] tracking-[0.1em] text-[var(--text-4)] uppercase"
        style={{ fontFamily: MONO }}
      >
        {label}
      </p>
    </div>
  );
}

/** How old a line is, in words. An unknown age says so, never "today". */
function ageLabel(days: number | null): string {
  return days === null ? "date unknown" : days === 0 ? "today" : days === 1 ? "yesterday" : `${days}d ago`;
}

/**
 * Stamp line under a card's lead line: where it came from and how old it is. ⚠️ Never just
 * the text: prose beside live figures reads as current. A stale one is dimmed above and keeps
 * its age here, in the same quiet grey as a fresh one (§394: amber on every card warned of
 * nothing).
 */
function HeadlineAge({ card }: { card: SummaryCard }) {
  const h = card.headline;
  if (!h) return null;
  return (
    <span className="block text-[10px] tracking-[0.1em] text-[var(--text-4)] uppercase" style={{ fontFamily: MONO }}>
      {h.source === "update" ? "Weekly update" : h.source === "dispatch" ? "Dispatch · Friday summary" : "Note"} ·{" "}
      {ageLabel(h.ageDays)}
    </span>
  );
}

/**
 * Dispatch's Friday summary (§395) in the detail view: the text, and what it was written from.
 * Written by a light-tier model from finished task titles only, so it says so.
 */
function WeekSummaryBlock({ summary }: { summary: NonNullable<SummaryCard["weekSummary"]> }) {
  const days = Math.floor((Date.now() - Date.parse(summary.at)) / 86_400_000);
  return (
    <section className="mt-4 rounded-[10px] bg-[var(--surface-1)] px-4 py-3" aria-label="Dispatch's Friday summary">
      <p className="text-[10px] tracking-[0.1em] text-[var(--text-4)] uppercase" style={{ fontFamily: MONO }}>
        Dispatch · Friday summary · {ageLabel(Number.isNaN(days) ? null : days)}
      </p>
      <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-1)]">
        {summary.text ?? "Nothing finished this week."}
      </p>
      {summary.tasks > 0 ? (
        <p className="mt-1.5 text-[12px] text-[var(--text-4)]">
          Written from {summary.tasks} finished {summary.tasks === 1 ? "task" : "tasks"} on the board.
        </p>
      ) : null}
    </section>
  );
}

/** The note's own age, in the detail view where it is edited. */
function NoteAge({ card }: { card: SummaryCard }) {
  if (!card.note) return null;
  return (
    <span className="block text-[10px] tracking-[0.1em] text-[var(--text-4)] uppercase" style={{ fontFamily: MONO }}>
      {card.noteAgeDays === null ? "Written — date unknown" : `Updated ${ageLabel(card.noteAgeDays)}`}
      {card.noteStale ? ` · over ${NOTE_STALE_DAYS} days old` : ""}
    </span>
  );
}

/** The two things you write about a client, edited together. */
function NoteEditor({ card }: { card: SummaryCard }) {
  const update = useUpdateClientSummary();
  const { error: toastError } = useToast();
  const [note, setNote] = useState(card.note ?? "");
  const [detail, setDetail] = useState(card.detail ?? "");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) {
      setNote(card.note ?? "");
      setDetail(card.detail ?? "");
    }
  }, [card.note, card.detail, editing]);

  if (editing) {
    return (
      <div className="space-y-4">
        <div>
          <label
            className="mb-1.5 block text-[10px] tracking-[0.1em] text-[var(--text-4)] uppercase"
            style={{ fontFamily: MONO }}
            htmlFor={`summary-${card.id}`}
          >
            Summary — the line on the card
          </label>
          <textarea
            id={`summary-${card.id}`}
            className="app-input min-h-[64px] text-base leading-relaxed sm:text-[14px]"
            value={note}
            autoFocus
            placeholder="One or two lines. Where does this client stand?"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div>
          <label
            className="mb-1.5 block text-[10px] tracking-[0.1em] text-[var(--text-4)] uppercase"
            style={{ fontFamily: MONO }}
            htmlFor={`detail-${card.id}`}
          >
            Fuller update — only in here
          </label>
          <textarea
            id={`detail-${card.id}`}
            className="app-input min-h-[150px] text-base leading-relaxed sm:text-[14px]"
            value={detail}
            placeholder="The longer account: what happened, what is next, what you are watching."
            onChange={(e) => setDetail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setNote(card.note ?? "");
                setDetail(card.detail ?? "");
                setEditing(false);
              }
            }}
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="app-button app-button-primary app-button-xs"
            disabled={update.isPending}
            onClick={async () => {
              try {
                await update.mutateAsync({ clientId: card.id, note, detail });
                setEditing(false);
              } catch (err) {
                // Stays open with what they typed.
                toastError("Couldn't save the summary", err instanceof Error ? err.message : undefined);
              }
            }}
          >
            {update.isPending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="app-button app-button-secondary app-button-xs"
            onClick={() => {
              setNote(card.note ?? "");
              setDetail(card.detail ?? "");
              setEditing(false);
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const written = card.note || card.detail;
  return (
    <div>
      {card.note ? (
        <p className="text-[14px] leading-relaxed whitespace-pre-wrap text-[var(--text-1)]">
          {card.note}
        </p>
      ) : null}
      {card.detail ? (
        <p
          className={`text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--text-2)] ${
            card.note ? "mt-3 border-t border-[var(--border-1)] pt-3" : ""
          }`}
        >
          {card.detail}
        </p>
      ) : null}
      {!written && <p className="text-[13px] text-[var(--text-4)]">No update written yet.</p>}
      {written && (
        <div className="mt-2">
          <NoteAge card={card} />
        </div>
      )}
      <button
        type="button"
        className="app-button app-button-secondary app-button-xs mt-3"
        onClick={() => setEditing(true)}
      >
        {written ? "Edit update" : "Write an update"}
      </button>
    </div>
  );
}

/**
 * The record — DESIGN.md's standard fixed-height two-column popup ("list + inspector").
 *
 * ⚠️ This shape is specified for exactly this case and must be reached for before
 * inventing another: pick one of a list, inspect it. The first cut was a single
 * 512px column with the detail floating in ~500px of empty space, which is not a
 * house dialog — it just happened to use the height clamp.
 *
 * Clients on the left, the selected one on the right, so the whole portfolio can be
 * walked without closing and reopening thirteen times.
 */
function BoardDetailModal({
  cards,
  selectedId,
  onSelect,
  onClose,
}: {
  cards: SummaryCard[];
  selectedId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const update = useUpdateClientSummary();
  // A card hidden from inside the popup leaves the list; fall back rather than
  // rendering an empty right-hand pane.
  const card = cards.find((c) => c.id === selectedId) ?? cards[0];
  if (!card) return null;

  return (
    <Modal open onClose={onClose} title="Client summary" panelClassName="w-full max-w-3xl">
      <div className="grid h-[460px] grid-cols-1 divide-x divide-[var(--border-2)] sm:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
        <ul className="hidden min-h-0 overflow-y-auto p-2 sm:block">
          {cards.map((c) => {
            const active = c.id === card.id;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left transition ${
                    active
                      ? "bg-[var(--brand-50)] text-[var(--brand-700)]"
                      : "hover:bg-[var(--surface-1)]"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-[13px]">{c.name}</span>
                  <span
                    className="shrink-0 text-[10px] tracking-[0.08em] text-[var(--text-4)]"
                    style={{ fontFamily: MONO }}
                  >
                    {c.devCount}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <h3 className="truncate text-[18px] text-[var(--text-1)]" style={{ fontFamily: SERIF }}>
              {card.name}
            </h3>

            {/* §395: Dispatch's Friday summary, above the note so the note stays the last
                thing on the page you write in. */}
            {card.weekSummary ? <WeekSummaryBlock summary={card.weekSummary} /> : null}

            <div className="mt-4">
              <NoteEditor card={card} />
            </div>

          </div>

          {/* ⚠️ Pinned, not scrolled with the prose. The figures are reference you
              glance at WHILE writing, so they have to stay put as the writing area
              grows — and it keeps the whole right-hand pane for what you type. */}
          <div className="shrink-0 border-t border-[var(--border-1)] px-5 pt-3">
            <div className="flex flex-wrap gap-x-8 gap-y-2">
              <Figure value={card.deliveredThisWeek} label="Done / 7d" />
              <Figure value={card.inFlight} label="In flight" />
              <Figure value={card.planned} label="To do" muted />
              <Figure value={card.devCount} label="Devs" muted />
            </div>

          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-2 pb-3">
            <a
              href={`/app/portal/${card.slug}`}
              className="text-[13px] text-[var(--brand-700)] hover:underline"
            >
              Open client →
            </a>
            <button
              type="button"
              className="text-[12px] text-[var(--text-4)] hover:underline"
              onClick={() => void update.mutateAsync({ clientId: card.id, hidden: true })}
            >
              Hide from board
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Card({
  card,
  index,
  onOpen,
}: {
  card: SummaryCard;
  index: number;
  onOpen: () => void;
}) {
  return (
    <>
      {/* The whole card is the control — a preview you click to read. Nothing else in
          it is interactive, so there are no nested buttons and no dead zones. */}
      <button
        type="button"
        onClick={onOpen}
        className="widget-card group flex min-w-0 flex-col text-left transition hover:border-[var(--brand-500)]"
      >
        <div className="widget-header w-full">
          <span
            className="widget-header__label flex min-w-0 items-center gap-2"
            style={{ fontFamily: MONO }}
          >
            {/* House card-grid grammar: one `NN //` sequence per screen, continuing
                from the portfolio card above. The order moves with attention, so the
                numbers are positional anchors for scanning, not client identifiers. */}
            <span className="widget-header__label--number shrink-0">
              {String(index).padStart(2, "0")}
            </span>
            <span className="truncate">
              {" // "}
              {card.name.toUpperCase()}
            </span>
          </span>
          <span className="widget-header__status shrink-0" style={{ fontFamily: MONO }}>
            {card.devCount} {card.devCount === 1 ? "DEV" : "DEVS"}
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col p-4">
          {card.headline ? (
            <>
              {/* ⚠️ Clamped to two lines, and the full text is NOT in a `title` — it
                  would be a tooltip nobody can reach on a phone. The detail view is
                  one click away and is the recoverable path. */}
              <p
                className={`line-clamp-2 text-[14px] leading-relaxed ${
                  card.headline.stale ? "text-[var(--text-3)]" : "text-[var(--text-1)]"
                }`}
              >
                {card.headline.text}
              </p>
              <div className="mt-2">
                <HeadlineAge card={card} />
              </div>
            </>
          ) : (
            <p className="text-[13px] text-[var(--text-4)] group-hover:text-[var(--brand-700)]">
              Write an update →
            </p>
          )}
        </div>
      </button>
    </>
  );
}

export function ClientSummaryBoardView() {
  const { data, isLoading, isError, error } = useClientSummaryBoard();
  const update = useUpdateClientSummary();
  const [showHidden, setShowHidden] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  if (isLoading) {
    return <p className="p-6 text-[13px] text-[var(--text-4)]">Loading the board…</p>;
  }
  if (isError || !data) {
    return (
      <p className="p-6 text-[13px] text-[var(--danger-500)]">
        {error instanceof Error ? error.message : "Could not load the summary."}
      </p>
    );
  }

  const { cards, hidden, hiddenCards } = data;

  return (
    <div className="space-y-4">
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label" style={{ fontFamily: MONO }}>
            <span className="widget-header__label--number">01</span>
            {" // THE PORTFOLIO"}
          </span>
          {/* ⚠️ A board quietly showing 12 of 13 looks complete and is not, so the
              hidden ones are never merely counted — this opens the list and each one
              can be put back from here. */}
          {hidden > 0 ? (
            <button
              type="button"
              onClick={() => setShowHidden((v) => !v)}
              className="app-button app-button-secondary app-button-xs shrink-0"
              aria-expanded={showHidden}
            >
              {showHidden ? "Hide" : "Show"} {hidden} hidden
            </button>
          ) : (
            <span className="widget-header__status shrink-0" style={{ fontFamily: MONO }}>
              NONE HIDDEN
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
          <Figure value={cards.length} label={cards.length === 1 ? "Client" : "Clients"} />
          {/* Distinct people, not a sum of the per-client figures — a developer works
              across several clients, so a sum would count placements. */}
          <Figure value={data.devTotal} label={data.devTotal === 1 ? "Dev" : "Devs"} />
        </div>
        {showHidden && hidden > 0 && (
          <div className="border-t border-[var(--border-1)] px-5 py-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {hiddenCards.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="text-[12px] text-[var(--text-3)] hover:underline"
                  onClick={() => void update.mutateAsync({ clientId: c.id, hidden: false })}
                >
                  {c.name} <span className="text-[var(--text-4)]">· show</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {cards.length === 0 ? (
        <p className="p-6 text-[13px] text-[var(--text-4)]">
          No clients to show — every one is hidden, or there are none yet.
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((c, i) => (
            <Card key={c.id} card={c} index={i + 2} onOpen={() => setOpenId(c.id)} />
          ))}
        </div>
      )}
      {openId && (
        <BoardDetailModal
          cards={cards}
          selectedId={openId}
          onSelect={setOpenId}
          onClose={() => setOpenId(null)}
        />
      )}
      {update.isError && (
        <p className="text-[12px] text-[var(--danger-500)]">
          {update.error instanceof Error ? update.error.message : "That change did not save."}
        </p>
      )}
    </div>
  );
}
