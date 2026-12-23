"use client";

/** The Recordings page's data (§449): the list, one recording, and the changes you can make. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { FilingClient, RecordingDetail, RecordingRow } from "@/types/recordings";

const LIST = ["recordings"] as const;
const one = (id: string) => ["recordings", id] as const;

type RecordingList = { recordings: RecordingRow[]; clients: FilingClient[] };

const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** A summary takes under a minute, so while one is being written the page looks again on its own. */
const WRITING_MS = 8_000;

export function useRecordings() {
  return useQuery({
    queryKey: LIST,
    queryFn: () => apiFetch<RecordingList>("/api/recordings"),
    refetchInterval: (q) => (q.state.data?.recordings.some((r) => r.status === "TRANSCRIBED") ? WRITING_MS : false),
    retry: 1,
  });
}

export function useRecording(id: string | null) {
  return useQuery({
    queryKey: one(id ?? "none"),
    queryFn: async () => (await apiFetch<{ recording: RecordingDetail }>(`/api/recordings/${id}`)).recording,
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data?.status === "TRANSCRIBED" ? WRITING_MS : false),
    retry: 1,
  });
}

export function useFileRecording(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (clientId: string | null) => apiFetch<{ client: FilingClient | null }>(`/api/recordings/${id}`, send("PATCH", { clientId })),
    onSuccess: ({ client }) => {
      qc.setQueryData<RecordingDetail>(one(id), (r) => (r ? { ...r, client } : r));
      qc.setQueryData<RecordingList>(LIST, (l) => (l ? { ...l, recordings: l.recordings.map((r) => (r.id === id ? { ...r, client } : r)) } : l));
    },
  });
}

export function useRenameRecording(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (title: string) => apiFetch<{ title: string }>(`/api/recordings/${id}`, send("PATCH", { title })),
    onSuccess: ({ title }) => {
      qc.setQueryData<RecordingDetail>(one(id), (r) => (r ? { ...r, title } : r));
      qc.setQueryData<RecordingList>(LIST, (l) => (l ? { ...l, recordings: l.recordings.map((r) => (r.id === id ? { ...r, title } : r)) } : l));
    },
  });
}

export function useNameSpeakers(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (speakers: Record<string, string>) => apiFetch<unknown>(`/api/recordings/${id}`, send("PATCH", { speakers })),
    // The notes change with the transcript, so read it all again before the dialog closes.
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: one(id) }), qc.invalidateQueries({ queryKey: LIST, exact: true })]),
  });
}

export function useDeleteRecording(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ deleted: boolean }>(`/api/recordings/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.setQueryData<RecordingList>(LIST, (l) => (l ? { ...l, recordings: l.recordings.filter((r) => r.id !== id) } : l)),
  });
}

/** Ticked on screen at once, and put back if it didn't save. */
export function useRecordingAction(id: string) {
  const qc = useQueryClient();
  const set = (itemId: string, done: boolean) =>
    qc.setQueryData<RecordingDetail>(one(id), (r) => (r ? { ...r, actionItems: r.actionItems.map((a) => (a.id === itemId ? { ...a, done } : a)) } : r));
  return useMutation({
    mutationFn: ({ itemId, done }: { itemId: string; done: boolean }) => apiFetch(`/api/recordings/actions/${itemId}`, send("PATCH", { done })),
    onMutate: ({ itemId, done }) => void set(itemId, done),
    onError: (_e, { itemId, done }) => void set(itemId, !done),
  });
}

export function useRetrySummary(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ recording: RecordingDetail }>(`/api/recordings/${id}/summary`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: LIST }),
  });
}
