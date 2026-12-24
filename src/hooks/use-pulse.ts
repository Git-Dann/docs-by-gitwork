"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { PulseScanRecord } from "@/types/pulse";
import {
  listPulseScans,
  getAiSearchReport,
  getAiAnswersReport,
  startAiAnswersRun,
  saveAiAnswersConfig,
  saveAiSearchConfig,
  createPulseScan,
  getPulseScan,
  getPulsePortfolio,
  getCodePortfolio,
  getPulseProjects,
  getPulseWork,
  getPulseProject,
  comparePulseScans,
  getPulseBenchmarks,
  getPulseScanHistory,
  getPulseScanDiff,
  emailPulseAudit,
  deletePulseScan,
  renamePulseScan,
  cancelPulseScan,
  retryPulseScan,
  reanalysePulseScan,
  generateProposalFromScan,
  getPulseStats,
  sharePulseScan,
  unsharePulseScan,
  triggerBrowserAgent,
  triggerDiscoveryKit,
  loadDemoScan,
  listMonitors,
  createMonitor,
  updateMonitor,
  deleteMonitor,
  listPulseLeads,
  importPulseLead,
  getPulseLeadPreview,
  updatePulseLead,
  deletePulseLead,
  getPulseEmbedConfig,
  updatePulseEmbedConfig,
  getPulseFindings,
  getPulseFixFacts,
  addPulseSignOff,
  getPulseProductMap,
  getPulseSignOffs,
  setPulseFindingDecision,
  sendPulseFindingToBoard,
  getPulseRecheck,
  getPulseSpeedWithout,
  getPulseReview,
  startPulseRecheck,
  startPulseSpeedWithout,
  startPulseReview,
} from "@/lib/api";

export function useSharePulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: sharePulseScan,
    onSuccess: (_data, scanId) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      // The list carries isShared/shareToken too, so it goes stale on a share.
      refreshScanLists(queryClient);
    },
  });
}

export function useUnsharePulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: unsharePulseScan,
    onSuccess: (_data, scanId) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      refreshScanLists(queryClient);
    },
  });
}

export function usePulseStats(enabled = true) {
  return useQuery({
    queryKey: ["pulse-stats"],
    queryFn: getPulseStats,
    staleTime: 1000 * 15,
    // Workspace-wide figures, so the route refuses an external caller. Skipping the
    // fetch keeps a guest from firing a request that can only 403.
    enabled,
  });
}

/** Every list a scan appears in: Pulse's own, and the projects grouped from it. */
function refreshScanLists(queryClient: QueryClient) {
  for (const key of ["pulse-scans", "pulse-projects", "pulse-project"]) queryClient.invalidateQueries({ queryKey: [key] });
}

export function usePulseScans(params?: { clientId?: string }, enabled = true) {
  return useQuery({
    queryKey: ["pulse-scans", params],
    queryFn: () => listPulseScans(params),
    enabled,
  });
}

export function usePulsePortfolio() {
  return useQuery({
    queryKey: ["pulse-portfolio"],
    queryFn: getPulsePortfolio,
    staleTime: 1000 * 15,
  });
}

export function usePulseProjects() {
  return useQuery({ queryKey: ["pulse-projects"], queryFn: getPulseProjects, staleTime: 1000 * 30 });
}

export function usePulseWork() {
  return useQuery({ queryKey: ["pulse-work"], queryFn: getPulseWork, staleTime: 1000 * 30 });
}

export function usePulseProject(slug: string) {
  return useQuery({ queryKey: ["pulse-project", slug], queryFn: () => getPulseProject(slug), enabled: !!slug });
}

export function usePulseCompare(scanId: string, against: string) {
  return useQuery({ queryKey: ["pulse-compare", scanId, against], queryFn: () => comparePulseScans(scanId, against), enabled: !!scanId && !!against });
}

export function useCodePortfolio() {
  return useQuery({ queryKey: ["code-portfolio"], queryFn: getCodePortfolio, staleTime: 1000 * 60 });
}

export function usePulseBenchmarks(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-benchmarks", scanId],
    queryFn: () => getPulseBenchmarks(scanId),
    enabled: enabled && Boolean(scanId),
    staleTime: 1000 * 60,
  });
}

export function usePulseScanHistory(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-scan-history", scanId],
    queryFn: () => getPulseScanHistory(scanId),
    enabled: enabled && Boolean(scanId),
    staleTime: 1000 * 60,
  });
}

export function usePulseScanDiff(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-scan-diff", scanId],
    queryFn: () => getPulseScanDiff(scanId),
    enabled: enabled && Boolean(scanId),
    staleTime: 1000 * 60,
  });
}

/** The team's decisions and board tasks for a scan's project (src/lib/pulse-findings.ts). */
export function usePulseFindings(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-findings", scanId],
    queryFn: () => getPulseFindings(scanId),
    enabled: enabled && Boolean(scanId),
    staleTime: 1000 * 30,
  });
}

/** What the product behind a scan is made of. It never changes once the scan is done. */
export function usePulseProductMap(scanId: string, enabled = true) {
  return useQuery({ queryKey: ["pulse-product-map", scanId], queryFn: () => getPulseProductMap(scanId), enabled: Boolean(scanId) && enabled, staleTime: Infinity, retry: 1 });
}

/** What people have confirmed about this product, and adding an answer. */
export function usePulseSignOffs(scanId: string) {
  return useQuery({ queryKey: ["pulse-sign-offs", scanId], queryFn: () => getPulseSignOffs(scanId), enabled: Boolean(scanId) });
}
export function useAddPulseSignOff(scanId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof addPulseSignOff>[1]) => addPulseSignOff(scanId, input),
    onSuccess: (data) => qc.setQueryData(["pulse-sign-offs", scanId], data),
  });
}

/** A scan's facts never change, so they are fetched once. */
export function usePulseFixFacts(scanId: string) {
  return useQuery({ queryKey: ["pulse-fix-facts", scanId], queryFn: () => getPulseFixFacts(scanId), enabled: Boolean(scanId), staleTime: Infinity, retry: 1 });
}

/** Which framework or host the ready-made fixes are written for: one choice for the whole scan. */
export function usePulseFixStack(scanId: string) {
  const qc = useQueryClient();
  const queryKey = ["pulse-fix-stack", scanId];
  const { data } = useQuery<import("@/lib/pulse-fix-kit").StackId | null>({ queryKey, queryFn: () => null, enabled: false, initialData: null, staleTime: Infinity });
  return { stack: data ?? null, setStack: (stack: import("@/lib/pulse-fix-kit").StackId) => qc.setQueryData(queryKey, stack) };
}

export function useSetPulseFindingDecision(scanId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { checkKey: string; alsoKeys?: string[]; decision: import("@/lib/pulse-findings").FindingDecision | null; note?: string | null; reviewInMonths?: number | null }) =>
      setPulseFindingDecision(scanId, input),
    onSuccess: (data) => qc.setQueryData(["pulse-findings", scanId], data),
  });
}

export function useSendPulseFindingToBoard(scanId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (checkKey: string) => sendPulseFindingToBoard(scanId, checkKey),
    onSuccess: (data) => {
      qc.setQueryData(["pulse-findings", scanId], { targetKey: data.targetKey, clientId: data.clientId, states: data.states, tasks: data.tasks });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: ["pulse-work"] });
    },
  });
}

export function useEmailPulseAudit() {
  return useMutation({
    mutationFn: ({ scanId, ...input }: { scanId: string; to: string; message?: string }) => emailPulseAudit(scanId, input),
  });
}

export function usePulseScan(scanId: string) {
  return useQuery({
    queryKey: ["pulse-scan", scanId],
    queryFn: () => getPulseScan(scanId),
    enabled: Boolean(scanId),
    // Fallback polling — SSE hook keeps this inactive when stream is open
    refetchInterval: (query: { state: { data?: { scan: PulseScanRecord } | undefined } }) => {
      const scan = query.state.data?.scan;
      return scan?.status === "RUNNING" ? 5000 : false;
    },
  });
}

// Subscribes to the server-sent event stream for a RUNNING scan.
// Merges streamed state into the React Query cache so usePulseScan
// reflects live check/analysis updates without full refetch polling.
export function usePulseScanStream(scanId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const esRef = useRef<EventSource | null>(null);
  // Events that arrived before the mount fetch populated the cache. The stream is a
  // DELTA stream — it only ever sends each checkKey once — so an event dropped here
  // is lost for the rest of the scan. Buffer instead of dropping, then flush.
  const pendingChecks = useRef<PulseScanRecord["checks"]>([]);
  const pendingMeta = useRef<Partial<PulseScanRecord> | null>(null);

  useEffect(() => {
    if (!enabled || !scanId) return;

    const es = new EventSource(`/api/pulse/scans/${scanId}/stream`);
    esRef.current = es;
    pendingChecks.current = [];
    pendingMeta.current = null;

    // Apply whatever is buffered. Returns false while the base scan is still absent,
    // so the caller knows to keep retrying rather than assume the data landed.
    function flush(): boolean {
      if (!pendingChecks.current.length && !pendingMeta.current) return true;

      let applied = false;
      queryClient.setQueryData(
        ["pulse-scan", scanId],
        (old: { scan: PulseScanRecord } | undefined) => {
          if (!old?.scan) return old;
          applied = true;

          const byKey = new Map(old.scan.checks.map((c) => [c.checkKey, c]));
          for (const c of pendingChecks.current) byKey.set(c.checkKey, c);
          const checks = Array.from(byKey.values()).sort((a, b) => a.sortOrder - b.sortOrder);

          return { scan: { ...old.scan, ...(pendingMeta.current ?? {}), checks } };
        },
      );

      if (applied) {
        pendingChecks.current = [];
        pendingMeta.current = null;
      }
      return applied;
    }

    // While the mount fetch is in flight, retry the flush so buffered waves land as
    // soon as the base exists. Cleared once nothing is outstanding.
    const flushTimer = setInterval(() => {
      flush();
    }, 300);

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: string;
          scan?: Partial<PulseScanRecord>;
          checks?: PulseScanRecord["checks"];
        };

        // Delta: merge only the new checks into the cached scan (by checkKey),
        // re-sorting by sortOrder.
        if (msg.type === "checks" && msg.checks?.length) {
          pendingChecks.current = [...pendingChecks.current, ...msg.checks];
        }

        // Scalar state (status, healthScore, checksCompletedAt…) — small patch.
        // Buffered alongside the checks so `checksCompletedAt` can never be applied
        // while the checks that completed are still sitting unmerged — that ordering
        // is what rendered "All checks complete" beside a single category card.
        if (msg.type === "meta" && msg.scan) {
          pendingMeta.current = { ...(pendingMeta.current ?? {}), ...msg.scan };
        }

        flush();

        if (msg.type === "complete") {
          es.close();
          // One authoritative fetch to pick up the heavy AI payload (llmAnalysis,
          // discoveryKit, competitorData) that the delta stream intentionally omits.
          queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
          refreshScanLists(queryClient);
          queryClient.invalidateQueries({ queryKey: ["pulse-stats"] });
          queryClient.invalidateQueries({ queryKey: ["pulse-portfolio"] });
        }
      } catch {
        // ignore malformed events
      }
    };

    es.onerror = () => {
      es.close();
      // Fall back to polling — invalidate so usePulseScan refetches
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
    };

    return () => {
      clearInterval(flushTimer);
      es.close();
    };
  }, [scanId, enabled, queryClient]);
}

export function useCreatePulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createPulseScan,
    onSuccess: () => {
      refreshScanLists(queryClient);
    },
  });
}

export function useDeletePulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deletePulseScan,
    onSuccess: () => {
      refreshScanLists(queryClient);
      queryClient.invalidateQueries({ queryKey: ["pulse-stats"] });
      queryClient.invalidateQueries({ queryKey: ["pulse-portfolio"] });
    },
  });
}

export function useRenamePulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ scanId, projectName }: { scanId: string; projectName: string }) => renamePulseScan(scanId, projectName),
    onSuccess: (_data, { scanId }) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      refreshScanLists(queryClient);
    },
  });
}

export function useCancelPulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: cancelPulseScan,
    onSuccess: (_data, scanId) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      refreshScanLists(queryClient);
    },
  });
}

export function useRetryPulseScan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: retryPulseScan,
    onSuccess: (_data, scanId) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      refreshScanLists(queryClient);
    },
  });
}

export function useGeneratePulseProposal() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: generateProposalFromScan,
    onSuccess: (_data: { proposalId: string }, scanId: string) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      refreshScanLists(queryClient);
      queryClient.invalidateQueries({ queryKey: ["proposals"] });
    },
  });
}

export function useRunBrowserAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: triggerBrowserAgent,
    onSuccess: (_data, scanId) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
    },
  });
}

/** The AI code review on a scan. Asks again every few seconds while one is running. */
export function usePulseReview(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-review", scanId],
    queryFn: () => getPulseReview(scanId),
    enabled: enabled && Boolean(scanId),
    refetchInterval: (query) => (query.state.data?.review?.status === "RUNNING" ? 4_000 : false),
  });
}

export function useStartPulseReview(scanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => startPulseReview(scanId),
    onSuccess: (data) => queryClient.setQueryData(["pulse-review", scanId], data),
    // Somebody else may have just started one: show theirs.
    onError: () => queryClient.invalidateQueries({ queryKey: ["pulse-review", scanId] }),
  });
}

/** "Check again" on a scan. Asks every few seconds while a check is running. */
export function usePulseRecheck(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-recheck", scanId],
    queryFn: () => getPulseRecheck(scanId),
    enabled: enabled && Boolean(scanId),
    refetchInterval: (query) => (query.state.data?.recheck?.status === "RUNNING" ? 3_000 : false),
  });
}

export function useStartPulseRecheck(scanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (checkKeys: string[]) => startPulseRecheck(scanId, checkKeys),
    onSuccess: (data) => queryClient.setQueryData(["pulse-recheck", scanId], data),
    onError: () => queryClient.invalidateQueries({ queryKey: ["pulse-recheck", scanId] }),
  });
}

/** "What if this company's script were gone?" Asks every few seconds while the page is being tested. */
export function usePulseSpeedWithout(scanId: string, enabled = true) {
  return useQuery({
    queryKey: ["pulse-speed-without", scanId],
    queryFn: () => getPulseSpeedWithout(scanId),
    enabled: enabled && Boolean(scanId),
    refetchInterval: (query) => (query.state.data?.without?.status === "RUNNING" ? 5_000 : false),
  });
}

export function useStartPulseSpeedWithout(scanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => startPulseSpeedWithout(scanId),
    onSuccess: (data) => queryClient.setQueryData(["pulse-speed-without", scanId], data),
    onError: () => queryClient.invalidateQueries({ queryKey: ["pulse-speed-without", scanId] }),
  });
}

export function useRunDiscoveryKit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: triggerDiscoveryKit,
    onSuccess: (_data, scanId) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
    },
  });
}

export function useReanalysePulseScan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scanId, context }: { scanId: string; context?: string }) =>
      reanalysePulseScan(scanId, context),
    onSuccess: (_data, { scanId }) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-scan", scanId] });
      refreshScanLists(queryClient);
    },
  });
}

export function useLoadDemoScan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: loadDemoScan,
    onSuccess: () => {
      refreshScanLists(queryClient);
      queryClient.invalidateQueries({ queryKey: ["pulse-stats"] });
    },
  });
}

export function useMonitors() {
  return useQuery({
    queryKey: ["pulse-monitors"],
    queryFn: listMonitors,
    staleTime: 1000 * 30,
  });
}

export function useCreateMonitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createMonitor,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pulse-monitors"] });
    },
  });
}

/** Pulse → AI search for a range. `refresh` re-reads Google rather than the 15-minute cache. */
export function useAiSearchReport(range: number) {
  return useQuery({
    queryKey: ["ai-search", range],
    queryFn: () => getAiSearchReport(range).then((r) => r.report),
    staleTime: 1000 * 60 * 5,
  });
}

export function useRefreshAiSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (range: number) => getAiSearchReport(range, true).then((r) => r.report),
    onSuccess: (report) => qc.setQueryData(["ai-search", report.range], report),
  });
}

export function useSaveAiSearchConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: saveAiSearchConfig,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-search"] }),
  });
}

/** Pulse → AI search buyer questions. Polls every 5s while a run is in progress. */
export function useAiAnswersReport() {
  return useQuery({
    queryKey: ["ai-answers"],
    queryFn: () => getAiAnswersReport().then((r) => r.report),
    staleTime: 1000 * 60,
    refetchInterval: (q) => (q.state.data?.running ? 5000 : false),
  });
}

export function useStartAiAnswersRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: startAiAnswersRun,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-answers"] }),
  });
}

export function useSaveAiAnswersConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: saveAiAnswersConfig,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-answers"] }),
  });
}

export function usePulseLeads() {
  return useQuery({
    queryKey: ["pulse-leads"],
    queryFn: listPulseLeads,
    staleTime: 1000 * 30,
  });
}

export function usePulseEmbedConfig() {
  return useQuery({
    queryKey: ["pulse-embed-config"],
    queryFn: getPulseEmbedConfig,
    staleTime: 1000 * 30,
  });
}

export function useSetPulseEmbedConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updatePulseEmbedConfig,
    onSuccess: (data) => {
      queryClient.setQueryData(["pulse-embed-config"], data);
    },
  });
}

export function useImportPulseLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: importPulseLead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pulse-leads"] });
      refreshScanLists(queryClient);
    },
  });
}

export function useUpdatePulseLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ leadId, patch }: { leadId: string; patch: { name?: string; business?: string; email?: string } }) =>
      updatePulseLead(leadId, patch),
    onSuccess: (_d, { leadId }) => {
      queryClient.invalidateQueries({ queryKey: ["pulse-leads"] });
      queryClient.invalidateQueries({ queryKey: ["pulse-lead-preview", leadId] });
    },
  });
}

export function useDeletePulseLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deletePulseLead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pulse-leads"] }),
  });
}

export function usePulseLeadPreview(leadId: string | null) {
  return useQuery({
    queryKey: ["pulse-lead-preview", leadId],
    queryFn: () => getPulseLeadPreview(leadId as string),
    enabled: leadId != null,
    staleTime: 1000 * 30,
  });
}

export function useUpdateMonitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ monitorId, ...input }: { monitorId: string; frequency?: "DAILY" | "WEEKLY" | "OFF"; isActive?: boolean; alertThreshold?: number; digestEmails?: string[] }) =>
      updateMonitor(monitorId, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pulse-monitors"] });
    },
  });
}

export function useDeleteMonitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteMonitor,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pulse-monitors"] });
    },
  });
}
