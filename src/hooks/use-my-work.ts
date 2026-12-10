"use client";

/**
 * My work (§282): the caller's own to-dos and lists. One query holds the whole snapshot (a
 * personal list is small), and every change is applied to it at once so ticking an item off
 * never waits on the network.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { MyWorkItemDTO, MyWorkListDTO, MyWorkSnapshot, MyWorkStatus } from "@/types/my-work";

export const MY_WORK_KEY = ["my-work"] as const;

export type MyWorkItemPatch = {
  title?: string;
  note?: string | null;
  listId?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  status?: MyWorkStatus;
  orderKey?: number;
  repeat?: MyWorkItemDTO["repeat"];
  /** The owner's own calendar day: where a repeating item's next one goes. Sent, not stored. */
  today?: string;
};

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function useMyWork(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: MY_WORK_KEY,
    queryFn: () => apiFetch<MyWorkSnapshot>("/api/my-work"),
    enabled: opts.enabled ?? true,
    staleTime: 30_000,
    // A refusal (a guest, or "view as") won't change on a retry.
    retry: 1,
  });
}

export function useCreateMyWorkItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { title: string; note?: string; listId?: string | null; dueDate?: string | null; dueTime?: string | null }) =>
      apiFetch<{ item: MyWorkItemDTO }>("/api/my-work/items", json("POST", input)),
    onSuccess: ({ item }) => {
      qc.setQueryData<MyWorkSnapshot>(MY_WORK_KEY, (old) => (old ? { ...old, items: [...old.items, item] } : old));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: MY_WORK_KEY }),
  });
}

export function useUpdateMyWorkItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: MyWorkItemPatch }) =>
      apiFetch<{ item: MyWorkItemDTO }>(`/api/my-work/items/${id}`, json("PATCH", patch)),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: MY_WORK_KEY });
      const prev = qc.getQueryData<MyWorkSnapshot>(MY_WORK_KEY);
      qc.setQueryData<MyWorkSnapshot>(MY_WORK_KEY, (old) =>
        old
          ? {
              ...old,
              items: old.items.map((it) => {
                if (it.id !== id) return it;
                // eslint-disable-next-line @typescript-eslint/no-unused-vars
                const { today: _today, ...fields } = patch;
                const next: MyWorkItemDTO = { ...it, ...fields } as MyWorkItemDTO;
                if (patch.dueDate === null) {
                  next.dueTime = null;
                  next.repeat = null;
                }
                if (patch.status !== undefined) next.completedAt = patch.status === "DONE" ? new Date().toISOString() : null;
                return next;
              }),
            }
          : old,
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(MY_WORK_KEY, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: MY_WORK_KEY }),
  });
}

export function useDeleteMyWorkItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ ok: true }>(`/api/my-work/items/${id}`, { method: "DELETE" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: MY_WORK_KEY });
      const prev = qc.getQueryData<MyWorkSnapshot>(MY_WORK_KEY);
      qc.setQueryData<MyWorkSnapshot>(MY_WORK_KEY, (old) => (old ? { ...old, items: old.items.filter((i) => i.id !== id) } : old));
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(MY_WORK_KEY, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: MY_WORK_KEY }),
  });
}

export function useCreateMyWorkList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => apiFetch<{ list: MyWorkListDTO }>("/api/my-work/lists", json("POST", { name })),
    onSuccess: ({ list }) => {
      qc.setQueryData<MyWorkSnapshot>(MY_WORK_KEY, (old) => (old ? { ...old, lists: [...old.lists, list] } : old));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: MY_WORK_KEY }),
  });
}

export function useRenameMyWorkList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      apiFetch<{ list: MyWorkListDTO }>(`/api/my-work/lists/${id}`, json("PATCH", { name })),
    onSettled: () => qc.invalidateQueries({ queryKey: MY_WORK_KEY }),
  });
}

export function useDeleteMyWorkList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ ok: true }>(`/api/my-work/lists/${id}`, { method: "DELETE" }),
    onSettled: () => qc.invalidateQueries({ queryKey: MY_WORK_KEY }),
  });
}
