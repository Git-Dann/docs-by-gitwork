"use client";

/** Choose which client a recording is filed under (§449), and say plainly who will see it. */

import { useState } from "react";
import { CheckIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useFileRecording } from "@/hooks/use-recordings";
import { cn } from "@/lib/format";
import type { FilingClient, RecordingDetail } from "@/types/recordings";

export function FileDialog({ recording, clients, onClose }: { recording: RecordingDetail; clients: FilingClient[]; onClose: () => void }) {
  const file = useFileRecording(recording.id);
  const { success } = useToast();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<FilingClient | null>(recording.client);
  const q = query.trim().toLowerCase();
  const shown = q ? clients.filter((c) => c.name.toLowerCase().includes(q)) : clients;

  const save = (client: FilingClient | null) =>
    file.mutate(client?.id ?? null, {
      onSuccess: () => {
        success(client ? `Filed under ${client.name}` : "Only you can see it now");
        onClose();
      },
    });

  return (
    <Modal open onClose={onClose} title="File under a client" panelClassName="flex h-[80vh] max-h-[560px] w-full max-w-md flex-col">
      <div className="shrink-0 space-y-3 p-4 pb-3">
        <p className="text-[13px] text-[var(--text-3)]">
          Everyone on your team who can open the client in Portal will be able to play it and read the notes and transcript. The client won&apos;t, unless someone shares them to their wiki.
        </p>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a client" aria-label="Find a client" className="app-input w-full" />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto border-y border-[var(--border-1)] px-2 py-1">
        {shown.map((c) => {
          const on = picked?.id === c.id;
          return (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => setPicked(c)}
                className={cn("flex w-full items-center justify-between gap-3 rounded-[6px] px-3 py-2.5 text-left text-sm transition-colors", on ? "bg-[var(--brand-50)] font-medium text-[var(--brand-700)]" : "text-[var(--text-1)] hover:bg-[var(--surface-1)]")}
              >
                <span className="min-w-0 truncate">{c.name}</span>
                {on ? <CheckIcon className="h-4 w-4 shrink-0" aria-hidden /> : null}
              </button>
            </li>
          );
        })}
        {shown.length === 0 ? <li className="px-3 py-8 text-center text-sm text-[var(--text-4)]">{clients.length ? `No client matches "${query}".` : "You aren't on any clients yet. An Admin can add you in Settings, Team."}</li> : null}
      </ul>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 p-4">
        {file.isError ? <p className="mr-auto text-xs text-[var(--danger-500)]">{file.error instanceof Error ? file.error.message : "That didn't save. Try again."}</p> : null}
        {recording.client ? (
          <Button disabled={file.isPending} onClick={() => save(null)} className="mr-auto">
            Take it back
          </Button>
        ) : null}
        <Button variant="primary" loading={file.isPending} disabled={!picked || picked.id === recording.client?.id} onClick={() => save(picked)}>
          File it
        </Button>
      </div>
    </Modal>
  );
}
