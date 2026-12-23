"use client";

import { useMemo, useState } from "react";
import { MegaphoneIcon, PaperAirplaneIcon, CheckCircleIcon } from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { useClientList } from "@/hooks/use-proposals";
import { useBroadcastUpdate, useRecentSlackUpdates } from "@/hooks/use-tasks";

/**
 * DevOps broadcast — a free-form update posted to one or many client Slack
 * channels, no tasks required. Gated to the `tasks.publish` lead (rendered only
 * when `enabled`). Compact dashboard card → "New broadcast" opens the composer.
 */
export function BroadcastComposer({
  index = 0,
  enabled = true,
  side = false,
}: {
  index?: number;
  enabled?: boolean;
  /** Beside the roll-up on HQ (§282): the card fills the column, the button sits at its foot. */
  side?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { data: recent } = useRecentSlackUpdates(enabled);

  // A reply that isn't a list (the demo's catch-all answers `{}`) means no broadcasts, not a crash.
  const lastBroadcast = (Array.isArray(recent) ? recent : []).find((r) => r.kind === "BROADCAST" && r.clientId === null) ?? null;
  const lastLabel = lastBroadcast
    ? `Last broadcast · ${new Date(lastBroadcast.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
    : "No broadcasts yet today.";

  return (
    <section className={cn("widget-card", side && "flex h-full flex-col")} data-hq-card="broadcast">
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{String(index).padStart(2, "0")}</span>
          {" // DEVOPS BROADCAST"}
        </span>
      </div>
      {/* One line, not a paragraph and a button floating in a tall card: the
          action is the content. */}
      <div
        className={
          side
            ? "flex flex-1 flex-col items-start justify-between gap-4 px-4 py-4"
            : "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3"
        }
      >
        <div className="min-w-0">
          <p className="text-sm text-[var(--text-2)]">Post a free-form update to client channels.</p>
          <p className="widget-timestamp mt-0.5">{lastLabel}</p>
        </div>
        <Button
          type="button"
          variant="primary"
          leadingIcon={<MegaphoneIcon className="h-4 w-4" />}
          onClick={() => setOpen(true)}
        >
          New broadcast
        </Button>
      </div>
      {open ? <BroadcastModal onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

function BroadcastModal({ onClose }: { onClose: () => void }) {
  const { data } = useClientList({ status: "ACTIVE" });
  const clients = useMemo(() => data?.clients ?? [], [data]);
  const broadcast = useBroadcastUpdate();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [perClient, setPerClient] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [toRollup, setToRollup] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const canSend = selected.size > 0 && message.trim().length > 0 && !broadcast.isPending;

  async function handleSend() {
    setError(null);
    setResult(null);
    const clientIds = [...selected];
    const perClientMessages = perClient
      ? Object.fromEntries(
          clientIds
            .map((id) => [id, overrides[id]?.trim()] as const)
            .filter(([, v]) => Boolean(v)),
        )
      : undefined;
    try {
      const r = await broadcast.mutateAsync({
        clientIds,
        message: message.trim(),
        perClientMessages,
        toRollup,
      });
      if (r.failed.length > 0) {
        // Stay open: sending again would post twice where it worked.
        setResult(`Posted to ${r.postedCount}. Slack refused ${r.failed.join(", ")}: check Foundry is in that channel.`);
        return;
      }
      setResult(
        r.postedCount > 0
          ? `Posted to ${r.postedCount} channel${r.postedCount === 1 ? "" : "s"}.`
          : "Saved, but no Slack channels are configured for those clients.",
      );
      setTimeout(onClose, 1200);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Broadcast failed");
    }
  }

  return (
    <Modal open onClose={onClose} panelClassName="app-dialog-fixed w-full max-w-2xl">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-2)] px-6 py-4">
        <div>
          <p className="widget-data-label">DEVOPS BROADCAST</p>
          <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[var(--text-1)]">
            Post an update
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-4)]">
            Sends to each selected client&apos;s internal Slack channel, and to the channel shared with the client if one is linked.
          </p>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {/* Clients */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="widget-data-label text-[var(--text-3)]">CLIENTS</p>
            <button
              type="button"
              className="text-[11px] font-medium text-[var(--brand-700)] hover:underline"
              onClick={() =>
                setSelected((prev) =>
                  prev.size === clients.length ? new Set() : new Set(clients.map((c) => c.id)),
                )
              }
            >
              {selected.size === clients.length && clients.length > 0 ? "Clear all" : "Select all"}
            </button>
          </div>
          <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
            {clients.map((c) => (
              <label
                key={c.id}
                className="inline-flex cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--surface-1)]"
              >
                <input
                  type="checkbox"
                  checked={selected.has(c.id)}
                  onChange={() => toggle(c.id)}
                  className="h-3.5 w-3.5 cursor-pointer accent-[var(--brand-700)]"
                />
                <span className="truncate">{c.name}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Message */}
        <div>
          <p className="widget-data-label mb-2 text-[var(--text-3)]">MESSAGE</p>
          <textarea
            className="app-textarea w-full"
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="What's the update?"
          />
        </div>

        {/* Per-client override */}
        <div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-2)]">
            <input
              type="checkbox"
              checked={perClient}
              onChange={() => setPerClient((v) => !v)}
              className="h-3.5 w-3.5 cursor-pointer accent-[var(--brand-700)]"
            />
            Customise the message per client
          </label>
          {perClient && selected.size > 0 ? (
            <div className="mt-3 space-y-2.5">
              {clients
                .filter((c) => selected.has(c.id))
                .map((c) => (
                  <div key={c.id}>
                    <p className="mb-1 text-[11px] font-medium text-[var(--text-3)]">{c.name}</p>
                    <textarea
                      className="app-textarea w-full"
                      rows={2}
                      value={overrides[c.id] ?? ""}
                      onChange={(e) => setOverrides((prev) => ({ ...prev, [c.id]: e.target.value }))}
                      placeholder="Leave blank to use the shared message"
                    />
                  </div>
                ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-2)] px-6 py-4">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-2)]">
          <input
            type="checkbox"
            checked={toRollup}
            onChange={() => setToRollup((v) => !v)}
            className="h-3.5 w-3.5 cursor-pointer accent-[var(--brand-700)]"
          />
          Also post to roll-up
        </label>
        <div className="flex items-center gap-3">
          {error ? <span className="text-xs text-[var(--danger-500)]">{error}</span> : null}
          {result ? (
            <span className={cn("inline-flex items-center gap-1 text-xs font-medium", "text-emerald-600")}>
              <CheckCircleIcon className="h-4 w-4" /> {result}
            </span>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={onClose} disabled={broadcast.isPending}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                leadingIcon={<PaperAirplaneIcon className="h-4 w-4" />}
                onClick={handleSend}
                loading={broadcast.isPending}
                disabled={!canSend}
              >
                Send broadcast
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
