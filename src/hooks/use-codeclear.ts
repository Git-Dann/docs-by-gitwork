"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addCodeClearCandidateNote,
  bulkUpdateCodeClearCandidates,
  createCodeClearCandidate,
  createPlacement,
  deleteCodeClearCandidate,
  getCodeClearCandidate,
  getCodeClearStats,
  listCodeClearCandidates,
  listTechStacks,
  runPlacementValidation,
  setCandidateCurrentClients,
  updatePlacement,
  deletePlacement,
  updateCodeClearCandidate,
} from "@/lib/api";
import { refreshStaff } from "@/hooks/staff-refresh";
import type { CandidateListParams } from "@/types/codeclear";

export function useCodeClearStats() {
  return useQuery({
    queryKey: ["codeclear", "stats"],
    queryFn: getCodeClearStats,
    staleTime: 1000 * 15,
  });
}

export function useCodeClearCandidates(filters: Partial<CandidateListParams> = {}) {
  return useQuery({
    queryKey: ["codeclear", "candidates", filters],
    queryFn: () => listCodeClearCandidates(filters),
    staleTime: 1000 * 10,
    // Keep the previous result visible while a new filter combination
    // is fetching. Without this React Query treats every filter change
    // as a fresh query (data → undefined → loading), so the table
    // flickers/unmounts every time you tweak a select. Now the rows
    // stay put and you get an `isPlaceholderData` flag to dim/animate
    // them if desired.
    placeholderData: keepPreviousData,
    // Poll every 4 s while any candidate has an analysis in flight
    refetchInterval: (query) => {
      const items = query.state.data?.items;
      const hasRunning = items?.some((item) => item.analysisState === "RUNNING");
      return hasRunning ? 4000 : false;
    },
  });
}

export function useCodeClearCandidate(id: string | null) {
  return useQuery({
    queryKey: ["codeclear", "candidate", id],
    queryFn: () => getCodeClearCandidate(id as string),
    enabled: Boolean(id),
    staleTime: 1000 * 5,
    refetchInterval: (query) => {
      const candidate = query.state.data?.candidate;
      return candidate?.latestGitHubAnalysis?.status === "RUNNING" ? 4000 : false;
    },
  });
}

export function useCreateCodeClearCandidate() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createCodeClearCandidate,
    onSuccess: () => void refreshStaff(queryClient),
  });
}

export function useBulkUpdateCodeClearCandidates() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: bulkUpdateCodeClearCandidates,
    onSuccess: () => void refreshStaff(queryClient),
  });
}

export function useUpdateCodeClearCandidate(id: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: Parameters<typeof updateCodeClearCandidate>[1]) =>
      updateCodeClearCandidate(id as string, input),
    onSuccess: (result) => {
      queryClient.setQueryData(["codeclear", "candidate", id], result);
      void refreshStaff(queryClient);
    },
  });
}

export function useDeleteCodeClearCandidate() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteCodeClearCandidate,
    onSuccess: (_result, id) => void refreshStaff(queryClient, id),
  });
}

export function useAddCodeClearCandidateNote(id: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { body: string }) => addCodeClearCandidateNote(id as string, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["codeclear", "candidate", id] });
      queryClient.invalidateQueries({ queryKey: ["codeclear", "stats"] });
    },
  });
}

export function useCreatePlacement(candidateId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: Parameters<typeof createPlacement>[1]) =>
      createPlacement(candidateId as string, input),
    onSuccess: () => void refreshStaff(queryClient),
  });
}

export function useUpdatePlacement(candidateId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      placementId,
      input,
    }: {
      placementId: string;
      input: Parameters<typeof updatePlacement>[2];
    }) => updatePlacement(candidateId as string, placementId, input),
    onSuccess: () => void refreshStaff(queryClient),
  });
}

export function useDeletePlacement(candidateId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (placementId: string) =>
      deletePlacement(candidateId as string, placementId),
    onSuccess: () => void refreshStaff(queryClient),
  });
}

/**
 * Trigger the per-engagement scoped GitHub validation scan.
 */
export function useRunPlacementValidation(candidateId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (placementId: string) =>
      runPlacementValidation(candidateId as string, placementId),
    onSuccess: () => void refreshStaff(queryClient),
  });
}

export function useTechStacks() {
  return useQuery({
    queryKey: ["codeclear", "tech-stacks"],
    queryFn: listTechStacks,
    staleTime: 1000 * 60 * 5,
  });
}

// Multi-client setter — set the full list of clients the dev is engaged
// with right now. Empty array = unassigned.
export function useSetCandidateCurrentClients(candidateId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (clientIds: string[]) =>
      setCandidateCurrentClients(candidateId, clientIds),
    onSuccess: () => void refreshStaff(queryClient),
  });
}
