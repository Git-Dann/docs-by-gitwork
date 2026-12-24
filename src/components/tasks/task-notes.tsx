"use client";

/**
 * A card's notes, in the task drawer. They're the team's own. Where the card is linked to the
 * client's tool (CLAUDE.md §483) their comments show here too, and one note at a time can be sent
 * there: the box is never ticked for anyone, and clears itself after each note.
 */

import { useRef, useState } from "react";
import { MentionInput, MentionText, type MentionCandidate } from "@/components/tasks/mention-input";
import { TaskAvatar } from "@/components/tasks/task-avatar";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useCardIntegration } from "@/hooks/use-integrations";
import { useAddTaskComment, useResendTaskComment } from "@/hooks/use-tasks";
import { formatDate } from "@/lib/format";
import type { TaskCommentDTO, TaskDetailDTO } from "@/types/tasks";

const MONO = { fontFamily: "var(--font-mono)" };

function Sent({ taskId, note }: { taskId: string; note: TaskCommentDTO }) {
  const resend = useResendTaskComment(taskId);
  const { sent } = note;
  if (!sent) return null;
  if (sent.state !== "failed") return <p className="mt-1 text-[11px] text-[var(--text-3)]">{sent.state === "sent" ? `Also sent to ${sent.tool}` : `Sending to ${sent.tool}…`}</p>;
  return (
    <p className="mt-1 text-[11px] text-[var(--warning-text)] [overflow-wrap:anywhere]">
      Not sent to {sent.tool}
      {sent.error ? `: ${sent.error}` : "."}{" "}
      <button type="button" className="font-medium text-[var(--brand-700)] hover:underline disabled:opacity-60" disabled={resend.isPending} onClick={() => resend.mutate(note.id)}>
        {resend.isPending ? "Sending…" : "Send again"}
      </button>
    </p>
  );
}

export function TaskNotes({ task, selfId, candidates }: { task: TaskDetailDTO; selfId?: string | null; candidates: MentionCandidate[] }) {
  const add = useAddTaskComment();
  const linked = useCardIntegration(task.id).data?.linked;
  const tool = linked?.canSendNotes ? linked.tool : null;
  const [note, setNote] = useState("");
  const [toTool, setToTool] = useState(false);
  // A double-press can't post it twice (isPending lags a render).
  const busy = useRef(false);

  async function submit() {
    const body = note.trim();
    if (!body || busy.current) return;
    busy.current = true;
    try {
      await add.mutateAsync({ id: task.id, body, toClientTool: Boolean(tool) && toTool });
      setNote("");
      setToTool(false);
    } catch {
      // The hook has said so; the words stay in the box.
    } finally {
      busy.current = false;
    }
  }

  return (
    <div data-task-notes>
      <p className="app-eyebrow mb-2">Notes {task.comments.length > 0 ? `· ${task.comments.length}` : ""}</p>
      <div className="space-y-2.5">
        {task.comments.map((c) => (
          <div key={c.id} className="flex gap-2.5">
            {c.from ? <Avatar name={c.from.author} size={24} /> : <TaskAvatar user={c.author} size={24} />}
            <div className="min-w-0 flex-1 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex min-w-0 items-baseline gap-1 text-xs">
                  <span className="truncate font-medium text-[var(--text-1)]">{c.from ? c.from.author : (c.author?.name ?? "Someone")}</span>
                  {c.from ? <span className="shrink-0 text-[var(--text-3)]">in {c.from.tool}</span> : null}
                </span>
                <span className="shrink-0 text-[10px] text-[var(--text-4)]" style={MONO}>
                  {formatDate(c.createdAt)}
                </span>
              </div>
              <p className="mt-0.5 whitespace-pre-wrap text-sm text-[var(--text-2)] [overflow-wrap:anywhere]">{c.from ? c.body : <MentionText body={c.body} selfId={selfId} />}</p>
              <Sent taskId={task.id} note={c} />
            </div>
          </div>
        ))}
        {task.comments.length === 0 ? <p className="text-xs text-[var(--text-4)]">No notes yet.</p> : null}
      </div>
      <div className="mt-3 flex items-end gap-2">
        <MentionInput value={note} onChange={setNote} candidates={candidates} placeholder="Add a note… (@ to mention)" onSubmit={() => void submit()} />
        <Button type="button" variant="secondary" onClick={() => void submit()} loading={add.isPending} disabled={!note.trim()}>
          {tool && toTool ? "Add and send" : "Add"}
        </Button>
      </div>
      {tool ? (
        <label className="mt-2 inline-flex cursor-pointer items-start gap-2 text-xs text-[var(--text-2)]">
          <input type="checkbox" checked={toTool} onChange={(e) => setToTool(e.target.checked)} className="mt-px h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--brand-700)]" />
          <span>
            Also send this note to {tool}
            <span className="block text-[var(--text-3)]">{toTool ? "The client will read it there, with your name on it." : "Otherwise it stays in Foundry."}</span>
          </span>
        </label>
      ) : null}
    </div>
  );
}
