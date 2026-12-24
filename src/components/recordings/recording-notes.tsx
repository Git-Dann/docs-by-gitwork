"use client";

/** One recording's notes (§449): who can see it, summary, actions, decisions and the transcript. */

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowLeftIcon, ArrowPathIcon, ArrowUpRightIcon, ClipboardDocumentIcon, FolderIcon, LockClosedIcon, PencilSquareIcon, TrashIcon, UserIcon } from "@heroicons/react/24/outline";
import { ActionProgress, ActionRow, DateTile, NoteCard, TranscriptView } from "@/components/clients/meetings/meeting-bits";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/motion/skeleton";
import { StatusDot } from "@/components/ui/motion/status-dot";
import { useToast } from "@/components/ui/toast";
import { useRecording, useRecordingAction, useRetrySummary } from "@/hooks/use-recordings";
import { formatDate } from "@/lib/format";
import type { PersonInfo } from "@/lib/meeting-insights";
import { clock, recordingState } from "@/lib/recordings";
import type { FilingClient, RecordingDetail } from "@/types/recordings";
import { AudioPlayer, type PlayerHandle } from "./audio-player";
import { FileDialog } from "./file-dialog";
import { DeleteDialog, RenameDialog } from "./manage-dialogs";
import { SpeakersDialog } from "./speakers-dialog";

/** The phone labels voices "Speaker 1"; there is no account to match one to. */
const asSpeaker = (name: string): PersonInfo => ({ name, src: null, role: null, href: null, side: "unknown" });

export function RecordingNotes({ id, clients, onBack }: { id: string; clients: FilingClient[]; onBack: () => void }) {
  const { data, error, isPending, refetch } = useRecording(id);
  return (
    <div className="space-y-3">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--accent)] lg:hidden">
        <ArrowLeftIcon className="h-4 w-4" aria-hidden />
        All recordings
      </button>
      {isPending ? (
        <div className="widget-card p-4">
          <SkeletonRows count={5} />
        </div>
      ) : error || !data ? (
        <div className="app-card rounded-[10px] p-5 text-sm text-[var(--text-2)]">
          <p>{error instanceof Error ? error.message : "This recording couldn't be loaded."}</p>
          <Button className="mt-3" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <Notes recording={data} clients={clients} onDeleted={onBack} />
      )}
    </div>
  );
}

function Notes({ recording: r, clients, onDeleted }: { recording: RecordingDetail; clients: FilingClient[]; onDeleted: () => void }) {
  const { success, error } = useToast();
  const tick = useRecordingAction(r.id);
  const retry = useRetrySummary(r.id);
  const [dialog, setDialog] = useState<"file" | "rename" | "delete" | "speakers" | null>(null);
  const state = recordingState(r.status, r.summaryError);
  const turns = (r.transcriptData ?? []).map((t) => ({ speaker: t.speaker, text: t.text, at: clock(t.startTime) }));
  const player = useRef<PlayerHandle>(null);
  const [heard, setHeard] = useState<number | null>(null);
  const hasAudio = Boolean(r.osUpload && !r.osUpload.audioDeletedAt);
  const lines = r.transcriptData ?? [];
  const current = heard === null ? -1 : lines.findLastIndex((t) => t.startTime <= heard + 0.05);
  const decisions = r.decisions ?? [];
  const bookmarks = r.bookmarks ?? [];
  const dates = r.analysis?.dates ?? [];
  const people = r.analysis?.people ?? [];
  const loose = [...(r.analysis?.followUps ?? []), ...(r.analysis?.openQuestions ?? [])].map((x) => x.text);
  const done = r.actionItems.filter((a) => a.done).length;
  // Numbered in the order they are drawn, whichever of them this recording has.
  const cards = [
    r.summary ? "summary" : null,
    r.actionItems.length ? "actions" : null,
    decisions.length ? "decisions" : null,
    bookmarks.length ? "bookmarks" : null,
    dates.length || people.length || loose.length ? "details" : null,
    turns.length ? "transcript" : null,
  ].filter(Boolean);
  const n = (card: string) => cards.indexOf(card) + 1;

  async function copyTranscript() {
    try {
      await navigator.clipboard.writeText(turns.map((t) => `${t.speaker}: ${t.text}`).join("\n"));
      success("Transcript copied");
    } catch {
      error("Couldn't copy", "Your browser blocked it. Select the text instead.");
    }
  }

  return (
    <div className="motion-rise space-y-3">
      <section className="widget-card p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <DateTile iso={r.startedAt} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-xl leading-snug text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
              {r.title}
            </h2>
            <p className="widget-timestamp mt-1">
              {r.startedAt ? new Date(r.startedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""}
              {r.durationMs ? ` · ${clock(r.durationMs / 1000)}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 gap-1">
            <IconButton label="Rename" onClick={() => setDialog("rename")}>
              <PencilSquareIcon className="h-4 w-4" aria-hidden />
            </IconButton>
            <IconButton label="Delete" danger onClick={() => setDialog("delete")}>
              <TrashIcon className="h-4 w-4" aria-hidden />
            </IconButton>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[8px] bg-[var(--surface-1)] px-3 py-2.5 text-[13px] text-[var(--text-2)]">
          {r.client ? <FolderIcon className="h-4 w-4 shrink-0" aria-hidden /> : <LockClosedIcon className="h-4 w-4 shrink-0" aria-hidden />}
          <span className="min-w-0 flex-1 basis-48">
            {r.client ? (
              <>
                Filed under{" "}
                <Link href={`/app/portal/${r.client.slug}`} className="inline-flex items-center gap-0.5 font-medium text-[var(--accent)] hover:underline">
                  {r.client.name}
                  <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
                </Link>
              </>
            ) : (
              "Only you can see this"
            )}
          </span>
          <Button onClick={() => setDialog("file")}>{r.client ? "Change" : "File under a client"}</Button>
        </div>
        {hasAudio ? <AudioPlayer ref={player} id={r.id} durationMs={r.durationMs} onTime={setHeard} /> : null}
        {hasAudio && r.osUpload?.audioDeleteAfter ? <p className="mt-1.5 text-[11px] text-[var(--text-4)]">Foundry keeps the audio until {formatDate(r.osUpload.audioDeleteAfter)}. The notes stay.</p> : null}
        {state.detail ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-[var(--text-2)]" role="status">
            <span className="flex min-w-0 flex-1 basis-60 items-start gap-2">
              <StatusDot tone={state.tone} motion={state.working ? "pulse" : "none"} className="mt-1.5" />
              <span>
                <span className="font-medium text-[var(--text-1)]">{state.label}.</span> {state.detail}
              </span>
            </span>
            {r.status === "ERROR" && turns.length ? (
              <Button
                loading={retry.isPending}
                leadingIcon={<ArrowPathIcon className="h-3.5 w-3.5" />}
                onClick={() => retry.mutate(undefined, { onError: (e) => error("Still no summary", e instanceof Error ? e.message : undefined) })}
              >
                {retry.isPending ? "Writing" : "Try again"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>

      {r.summary ? (
        <NoteCard n={n("summary")} label="Summary">
          <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--text-1)]">{r.summary}</p>
        </NoteCard>
      ) : null}

      {r.actionItems.length ? (
        <NoteCard n={n("actions")} label="Action items" right={<ActionProgress done={done} total={r.actionItems.length} />} bodyClassName="space-y-2">
          {r.actionItems.map((a) => (
            <ActionRow
              key={a.id}
              title={a.title}
              text={a.text}
              done={a.done}
              meta={
                a.owner || a.dueDate ? (
                  <span className="text-[11px] text-[var(--text-4)]">{[a.owner, a.dueDate ? `Due ${formatDate(a.dueDate)}` : null].filter(Boolean).join(" · ")}</span>
                ) : null
              }
              onToggleDone={() => tick.mutate({ itemId: a.id, done: !a.done }, { onError: () => error("That didn't save", "Try it again.") })}
            />
          ))}
        </NoteCard>
      ) : null}

      {decisions.length ? (
        <NoteCard n={n("decisions")} label="Decisions">
          <Lines items={decisions} />
        </NoteCard>
      ) : null}

      {bookmarks.length ? (
        <NoteCard n={n("bookmarks")} label="Bookmarks">
          <ul className="-mx-2">
            {bookmarks.map((b) => (
              <li key={b.at}>
                <Moment at={clock(b.at / 1000)} words={b.words} onPlay={hasAudio ? () => player.current?.playFrom(b.at / 1000) : undefined} />
              </li>
            ))}
          </ul>
        </NoteCard>
      ) : null}

      {cards.includes("details") ? (
        <NoteCard n={n("details")} label="People and dates" bodyClassName="space-y-4">
          {people.length ? <Group title="People" items={people.map((p) => (p.role ? `${p.name}, ${p.role}` : p.name))} /> : null}
          {dates.length ? <Group title="Dates" items={dates.map((d) => `${d.date ? formatDate(d.date) : d.text}: ${d.what}`)} /> : null}
          {loose.length ? <Group title="To follow up" items={loose} /> : null}
        </NoteCard>
      ) : null}

      {turns.length ? (
        <NoteCard
          n={n("transcript")}
          label="Transcript"
          right={
            <span className="flex items-center gap-3">
              <button type="button" onClick={() => setDialog("speakers")} className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-3)] hover:text-[var(--accent)]">
                <UserIcon className="h-3.5 w-3.5" aria-hidden />
                Name speakers
              </button>
              <button type="button" onClick={() => void copyTranscript()} className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-3)] hover:text-[var(--accent)]">
                <ClipboardDocumentIcon className="h-3.5 w-3.5" aria-hidden />
                Copy
              </button>
            </span>
          }
        >
          <TranscriptView turns={turns} resolve={asSpeaker} playing={current} onPlay={hasAudio ? (i) => player.current?.playFrom(lines[i].startTime) : undefined} />
        </NoteCard>
      ) : null}

      {dialog === "file" ? <FileDialog recording={r} clients={clients} onClose={() => setDialog(null)} /> : null}
      {dialog === "speakers" ? <SpeakersDialog recording={r} onClose={() => setDialog(null)} /> : null}
      {dialog === "rename" ? <RenameDialog recording={r} onClose={() => setDialog(null)} /> : null}
      {dialog === "delete" ? <DeleteDialog recording={r} onClose={() => setDialog(null)} onDeleted={onDeleted} /> : null}
    </div>
  );
}

function IconButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`flex h-9 w-9 items-center justify-center rounded-[6px] text-[var(--text-4)] transition-colors hover:bg-[var(--surface-1)] ${danger ? "hover:text-[var(--danger-500)]" : "hover:text-[var(--accent)]"}`}
    >
      {children}
    </button>
  );
}

/** A bookmark: when, and what was being said. It plays from there while the audio is kept. */
function Moment({ at, words, onPlay }: { at: string; words: string | null; onPlay?: () => void }) {
  const body = (
    <>
      <span className={`w-12 shrink-0 pt-0.5 font-mono text-[11px] tabular-nums ${onPlay ? "font-medium text-[var(--accent)]" : "text-[var(--text-2)]"}`}>{at}</span>
      <span className="line-clamp-2 min-w-0 flex-1 break-words">{words ?? "Bookmark"}</span>
    </>
  );
  const row = "flex w-full gap-2 rounded-[6px] px-2 py-2 text-left text-sm leading-relaxed text-[var(--text-1)]";
  return onPlay ? (
    <button type="button" onClick={onPlay} aria-label={`Play from ${at}${words ? `: ${words}` : ""}`} className={`${row} transition-colors hover:bg-[var(--surface-1)]`}>
      {body}
    </button>
  ) : (
    <div className={row}>{body}</div>
  );
}

function Group({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="mb-1.5 text-[12px] font-semibold text-[var(--text-2)]">{title}</h3>
      <Lines items={items} />
    </div>
  );
}

function Lines({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((text, i) => (
        <li key={i} className="flex gap-2 text-sm leading-relaxed text-[var(--text-1)]">
          <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--brand-500)]" />
          <span className="min-w-0 break-words">{text}</span>
        </li>
      ))}
    </ul>
  );
}
