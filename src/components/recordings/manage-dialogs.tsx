"use client";

/** Rename a recording, or delete it for good (§449). */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useDeleteRecording, useRenameRecording } from "@/hooks/use-recordings";
import type { RecordingDetail } from "@/types/recordings";

const reason = (e: unknown) => (e instanceof Error ? e.message : "That didn't work. Try again.");

export function RenameDialog({ recording, onClose }: { recording: RecordingDetail; onClose: () => void }) {
  const rename = useRenameRecording(recording.id);
  const [title, setTitle] = useState(recording.title);
  const name = title.trim();
  return (
    <Modal open onClose={onClose} title="Rename recording" panelClassName="w-full max-w-md">
      <form
        className="space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name) rename.mutate(name, { onSuccess: onClose });
        }}
      >
        <input autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-label="Name" className="app-input w-full" />
        {rename.isError ? <p className="text-xs text-[var(--danger-500)]">{reason(rename.error)}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={rename.isPending} disabled={!name || name === recording.title}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DeleteDialog({ recording, onClose, onDeleted }: { recording: RecordingDetail; onClose: () => void; onDeleted: () => void }) {
  const remove = useDeleteRecording(recording.id);
  const { success } = useToast();
  return (
    <Modal open onClose={onClose} title="Delete this recording?" panelClassName="w-full max-w-md">
      <div className="space-y-4 p-4 text-[13px] text-[var(--text-2)]">
        <p>
          <span className="font-medium text-[var(--text-1)]">{recording.title}</span>: the audio, transcript, summary and action items go from Foundry for good.
          {recording.client ? ` It also disappears for everyone on ${recording.client.name}, and from their wiki if it was shared there.` : ""}
        </p>
        <p className="text-[var(--text-4)]">Tasks already made from it stay on their boards. A copy on your phone stays until you delete it there.</p>
        {remove.isError ? <p className="text-xs text-[var(--danger-500)]">{reason(remove.error)}</p> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Keep it</Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => {
                  success("Recording deleted");
                  onDeleted();
                },
              })
            }
          >
            Delete for good
          </Button>
        </div>
      </div>
    </Modal>
  );
}
