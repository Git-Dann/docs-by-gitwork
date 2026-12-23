"use client";

/** Say who each voice in a recording is (§453). */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useNameSpeakers } from "@/hooks/use-recordings";
import { voiceOf, voices } from "@/lib/speakers";
import type { RecordingDetail } from "@/types/recordings";

export function SpeakersDialog({ recording, onClose }: { recording: RecordingDetail; onClose: () => void }) {
  const lines = recording.transcriptData ?? [];
  const found = voices(lines);
  const save = useNameSpeakers(recording.id);
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(found.map((v) => [v.voice, v.named ? v.name : ""])));
  const changed = Object.fromEntries(found.filter((v) => names[v.voice].trim() !== (v.named ? v.name : "")).map((v) => [v.voice, names[v.voice].trim()]));
  return (
    <Modal open onClose={onClose} title="Who's speaking?" panelClassName="w-full max-w-md">
      <form
        className="space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (Object.keys(changed).length) save.mutate(changed, { onSuccess: onClose });
        }}
      >
        {found.map((v, i) => (
          <label key={v.voice} className="block text-[13px]">
            <span className="font-medium text-[var(--text-1)]">Speaker {i + 1}</span>
            <span className="mt-0.5 block truncate text-[12px] text-[var(--text-4)]">&ldquo;{lines.find((l) => voiceOf(l) === v.voice)?.text}&rdquo;</span>
            <input
              autoFocus={i === 0}
              value={names[v.voice]}
              maxLength={60}
              placeholder="Name"
              onChange={(e) => setNames((n) => ({ ...n, [v.voice]: e.target.value }))}
              className="app-input mt-1.5 w-full"
            />
          </label>
        ))}
        <p className="text-xs text-[var(--text-4)]">The notes change too. Clear a name to go back to the number.</p>
        {save.isError ? <p className="text-xs text-[var(--danger-500)]">{save.error instanceof Error ? save.error.message : "That didn't save. Try again."}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!Object.keys(changed).length}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
