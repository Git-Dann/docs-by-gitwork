"use client";

import { useEffect, useMemo, useState } from "react";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { CheckIcon } from "@heroicons/react/16/solid";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/format";
import type { PreviewGroup } from "@/lib/standup-preview";

/**
 * Shows what a standup will say, and which clients get it, before it goes to Slack. Every
 * place that posts one opens this first (My Day, and the Desk on HQ since §486): it can reach
 * a channel shared with the client, and there is no taking back what they've read.
 */
export function PushConfirmModal({
  phase,
  groups,
  note,
  weekPlan,
  sending,
  onCancel,
  onSend,
}: {
  phase: "AM" | "PM" | null;
  groups: PreviewGroup[];
  note: string;
  weekPlan: string;
  sending: boolean;
  onCancel: () => void;
  /** `undefined` posts to every involved client (single-client dev); an explicit
   *  list restricts the post to the clients the dev ticked. */
  onSend: (clientIds: string[] | undefined) => void;
}) {
  // Distinct clients present in this phase's tasks (every group), in first-seen order.
  const clientsInPhase = useMemo(() => {
    const seen = new Map<string, string>();
    for (const g of groups) for (const t of g.tasks) if (!seen.has(t.client.id)) seen.set(t.client.id, t.client.name);
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [groups]);

  // The client picker only appears when there's an actual choice to make — a dev
  // whose work this phase touches a single client sees nothing and behaviour is
  // unchanged (Umer's request: "for devs working in more than 2 projects… an
  // option to select which project update we're targeting").
  const multiClient = clientsInPhase.length >= 2;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Reset the selection (default: all) only when the modal (re)opens for a phase. My Day refetches
  // when the window is focused, which hands over a new list: resetting on that ticked a client
  // back on after they'd been unticked, and the update went to their channel.
  useEffect(() => {
    setSelected(new Set(clientsInPhase.map((c) => c.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above: opening only
  }, [phase]);

  const activeIds = multiClient ? selected : new Set(clientsInPhase.map((c) => c.id));
  const shownGroups = groups
    .map((g) => ({ ...g, tasks: g.tasks.filter((t) => activeIds.has(t.client.id)) }))
    .filter((g) => g.tasks.length > 0);
  const shownCount = shownGroups.reduce((n, g) => n + g.tasks.length, 0);
  const shownClients = clientsInPhase.filter((c) => activeIds.has(c.id));
  // Nobody ticked is nothing to send, week plan or not: the server reads an empty list as "all".
  const nothing = (multiClient && selected.size === 0) || (shownCount === 0 && !weekPlan);

  function toggleClient(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Modal
      open={phase !== null}
      onClose={onCancel}
      title={phase === "AM" ? "Send morning standup" : "Send end-of-day update"}
      panelClassName="flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col"
    >
      {/* Body scrolls internally so a long standup never grows the panel past the
          viewport (which pushed the Cancel/Send footer off-screen). */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        {multiClient ? (
          <div>
            <p className="app-eyebrow mb-1.5">Post to</p>
            <div className="flex flex-wrap gap-2">
              {clientsInPhase.map((c) => {
                const on = selected.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleClient(c.id)}
                    aria-pressed={on}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-[7px] border px-2.5 py-1.5 text-xs font-medium transition",
                      on
                        ? "border-[var(--brand-400)] bg-[var(--surface-brand)] text-[var(--brand-800)]"
                        : "border-[var(--border-2)] bg-white text-[var(--text-3)] hover:bg-[var(--surface-1)]",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border",
                        on
                          ? "border-[var(--brand-700)] bg-[var(--brand-700)] text-white"
                          : "border-[var(--border-3)] bg-white",
                      )}
                    >
                      {on ? <CheckIcon className="h-2.5 w-2.5" /> : null}
                    </span>
                    {c.name}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--text-4)]">
              You&apos;re on multiple projects — pick which client channels this update posts to.
            </p>
          </div>
        ) : null}

        <p className="text-[13px] text-[var(--text-3)]">
          {shownClients.length > 0
            ? `Posts to ${shownClients.length} client ${shownClients.length === 1 ? "channel" : "channels"}: ${shownClients.map((c) => c.name).join(", ")}. A channel shared with the client gets it too.`
            : "This won't post to any client channel — nothing selected with a linked Slack channel."}
        </p>

        {weekPlan ? (
          <div>
            <p className="app-eyebrow mb-1">This week</p>
            <p className="whitespace-pre-wrap text-sm text-[var(--text-2)]">{weekPlan}</p>
          </div>
        ) : null}

        {shownCount === 0 ? (
          <p className="text-[13px] text-[var(--text-4)]">
            {multiClient
              ? "No tasks for the selected clients."
              : phase === "AM"
                ? "Nothing in progress."
                : "Nothing done, in review or in progress today."}
          </p>
        ) : (
          shownGroups.map((g) => (
            <div key={g.label}>
              <p className="app-eyebrow mb-1.5">
                {g.label} · {g.tasks.length}
              </p>
              <ul className="space-y-1">
                {g.tasks.map((t) => (
                  <li key={t.id} className="flex items-baseline gap-2 text-sm text-[var(--text-1)]">
                    <span className="text-[var(--text-4)]">•</span>
                    <span className="min-w-0 flex-1 truncate" title={`${t.title} · ${t.client.name}`}>
                      {t.title}
                      <span className="ml-1.5 text-[11px] text-[var(--text-4)]">{t.client.name}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}

        {note ? (
          <div>
            <p className="app-eyebrow mb-1">One thing I need</p>
            <p className="whitespace-pre-wrap text-sm text-[var(--text-2)]">{note}</p>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-2)] p-4">
        <Button type="button" variant="tertiary" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          leadingIcon={<PaperAirplaneIcon className="h-4 w-4" />}
          onClick={() => onSend(multiClient ? [...selected] : undefined)}
          loading={sending}
          disabled={nothing}
        >
          {nothing ? "Nothing to send" : "Send to Slack"}
        </Button>
      </div>
    </Modal>
  );
}
