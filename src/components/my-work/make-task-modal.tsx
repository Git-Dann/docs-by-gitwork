"use client";

/**
 * "Make it a client task" (§282): a to-do that turns out to be client work moves onto that
 * client's board, assigned to you, with its notes as the description and its day as the due
 * date. Then it leaves your list, so it isn't in two places. Only clients you can see are
 * offered, and the task API checks you may add to the one you pick.
 */

import { useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { Modal } from "@/components/ui/modal";
import { useClientList } from "@/hooks/use-proposals";
import { useCreateTask } from "@/hooks/use-tasks";
import { useDeleteMyWorkItem } from "@/hooks/use-my-work";
import type { MyWorkItemDTO } from "@/types/my-work";

export function MakeTaskModal({ item, onClose, onDone }: { item: MyWorkItemDTO; onClose: () => void; onDone: () => void }) {
  const { data: session } = useSession();
  const clients = useClientList({ status: "ACTIVE" });
  const createTask = useCreateTask();
  const removeItem = useDeleteMyWorkItem();
  const [clientId, setClientId] = useState("");
  // The task exists once made: trying again after the to-do failed to go must not make a second.
  const made = useRef(false);
  const options = clients.data?.clients ?? [];
  const busy = createTask.isPending || removeItem.isPending;

  const submit = async () => {
    if (!clientId || busy) return;
    if (!made.current) {
      await createTask.mutateAsync({
        clientId,
        title: item.title,
        description: item.note ?? undefined,
        dueDate: item.dueDate,
        assigneeIds: session?.user?.id ? [session.user.id] : [],
      });
      made.current = true;
    }
    await removeItem.mutateAsync(item.id);
    onDone();
  };

  return (
    <Modal open onClose={onClose} title="Make it a client task" panelClassName="w-full max-w-md">
      <div className="space-y-3 px-5 py-4">
        <p className="text-[13px] text-[var(--text-2)]">
          “{item.title}” goes onto the client&apos;s board, assigned to you, and comes off your list.
        </p>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-[var(--text-3)]">Client</span>
          <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="app-select w-full" disabled={clients.isPending || createTask.isSuccess}>
            <option value="">{clients.isPending ? "Loading clients…" : "Choose a client"}</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {createTask.isError ? <p className="text-xs text-[var(--danger-500)]">That client&apos;s board wouldn&apos;t take it. Your to-do is unchanged.</p> : null}
        {removeItem.isError ? <p className="text-xs text-[var(--danger-500)]">The task is on the board, but the to-do is still on your list. Try again to take it off.</p> : null}
      </div>
      <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="app-button app-button-primary app-button-sm" disabled={!clientId || busy} onClick={() => void submit().catch(() => undefined)}>
          {busy ? "Moving…" : "Make task"}
        </button>
      </div>
    </Modal>
  );
}
