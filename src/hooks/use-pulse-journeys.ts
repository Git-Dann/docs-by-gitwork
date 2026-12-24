"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { JourneyDraft } from "@/lib/pulse-journeys/templates";
import type { JourneyFrequency, JourneyRecord, JourneyRunDetail, JourneyStep, Viewport } from "@/lib/pulse-journeys/steps";

export interface JourneyInput {
  name: string;
  steps: JourneyStep[];
  baseUrl?: string;
  viewport?: Viewport;
  frequency?: JourneyFrequency;
  notifyOnBreak?: boolean;
  notifyOnRecovery?: boolean;
  /** Name to value. Null removes one. Values are sent once and never come back. */
  secrets?: Record<string, string | null>;
}

const JSON_HEADERS = { "Content-Type": "application/json" };
const send = <T,>(path: string, method: string, body?: unknown) => apiFetch<T>(path, { method, headers: JSON_HEADERS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export function usePulseJourneys(project: string) {
  return useQuery({
    queryKey: ["pulse-journeys", project],
    queryFn: () => apiFetch<{ journeys: JourneyRecord[]; baseUrl: string | null; secretsAvailable: boolean }>(`/api/pulse/journeys?project=${encodeURIComponent(project)}`),
    enabled: Boolean(project),
    // A scheduled or colleague's run shows its result without a reload.
    refetchInterval: (query) => (query.state.data?.journeys.some((j) => j.runs[0]?.status === "RUNNING") ? 3_000 : false),
  });
}

export function useScanJourneys(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-journeys-scan", scanId],
    queryFn: () => apiFetch<{ journeys: JourneyRecord[] }>(`/api/pulse/journeys?scanId=${encodeURIComponent(scanId)}`),
    enabled: enabled && Boolean(scanId),
    staleTime: 60_000,
  });
}

/** One run, asked for every second while it is under way. */
export function useJourneyRun(journeyId: string, runId: string | null) {
  return useQuery({
    queryKey: ["pulse-journey-run", journeyId, runId],
    queryFn: () => apiFetch<{ run: JourneyRunDetail }>(`/api/pulse/journeys/${journeyId}/runs/${runId}`),
    enabled: Boolean(runId),
    refetchInterval: (query) => (!query.state.data || query.state.data.run.status === "RUNNING" ? 1_000 : false),
  });
}

export function useJourneyActions(project: string) {
  const client = useQueryClient();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["pulse-journeys", project] });
    void client.invalidateQueries({ queryKey: ["pulse-journeys-scan"] });
  };
  return {
    create: useMutation({ mutationFn: (input: JourneyInput) => send<{ journey: JourneyRecord }>("/api/pulse/journeys", "POST", { project, ...input }), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, ...input }: Partial<JourneyInput> & { id: string; isActive?: boolean }) => send<{ journey: JourneyRecord }>(`/api/pulse/journeys/${id}`, "PATCH", input), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: string) => send(`/api/pulse/journeys/${id}`, "DELETE"), onSuccess: refresh }),
    run: useMutation({ mutationFn: (id: string) => send<{ runId: string }>(`/api/pulse/journeys/${id}/run`, "POST"), onSuccess: refresh }),
    suggest: useMutation({ mutationFn: (baseUrl?: string) => send<{ suggestions: JourneyDraft[]; problem: string | null; baseUrl: string }>("/api/pulse/journeys/suggest", "POST", { project, ...(baseUrl ? { baseUrl } : {}) }) }),
    refresh,
  };
}
