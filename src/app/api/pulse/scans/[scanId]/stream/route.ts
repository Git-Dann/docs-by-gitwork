import { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { unreadFromChecks } from "@/lib/pulse-unread";
import { prisma } from "@/lib/prisma";
import { requireScanAccess } from "@/server/pulse";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

// ── Delta SSE ────────────────────────────────────────────────────────────────
// Instead of re-sending the entire scan (all ~515 checks + the big AI JSON)
// every 2s, this streams only what's changed:
//   - `checks` events: just the checks the client hasn't seen yet (by checkKey)
//   - `meta`   events: small scalar state (status, healthScore, checksCompletedAt…)
//   - `complete` event: client does one authoritative refetch to pick up the
//     heavy AI payload (llmAnalysis/discoveryKit) exactly once.
// EventSource auto-reconnects past the 90s function cap; the server reads the
// per-connection `sent` set fresh on reconnect and the client de-dupes by
// checkKey, so no data is lost.

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const SCALAR_SELECT = {
  status: true,
  healthScore: true,
  previousHealthScore: true,
  checksCompletedAt: true,
  completedAt: true,
  errorCode: true,
  errorMessage: true,
} as const satisfies Prisma.PulseScanSelect;

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const CHECK_SELECT = {
  id: true,
  scanId: true,
  category: true,
  checkKey: true,
  label: true,
  status: true,
  detail: true,
  evidence: true,
  sortOrder: true,
  createdAt: true,
} as const satisfies Prisma.PulseScanCheckSelect;

function sseEvent(type: string, data: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ type, ...data })}\n\n`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  const { scanId } = await params;

  // ⚠️ SSE, so it cannot use `fromError` — the guard is caught and turned into the same
  // 404 the other sub-routes return. Without it a guest could stream the live progress
  // and check results of any scan in the workspace by id.
  try {
    await requireScanAccess(request, scanId);
  } catch {
    return new Response("Scan not found", { status: 404 });
  }

  const workspaceId = await workspaceIdForRequest(request);
  const initial = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: SCALAR_SELECT });
  if (!initial) return new Response("Scan not found", { status: 404 });

  const encoder = new TextEncoder();
  const sent = new Set<string>(); // checkKeys already delivered on this connection

  function scalars(s: {
    status: string; healthScore: number | null; previousHealthScore: number | null;
    checksCompletedAt: Date | null; completedAt: Date | null; errorCode: string | null; errorMessage: string | null;
  }) {
    return {
      status: s.status,
      healthScore: s.healthScore,
      previousHealthScore: s.previousHealthScore,
      checksCompletedAt: s.checksCompletedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
      errorCode: s.errorCode,
      errorMessage: s.errorMessage,
    };
  }

  // Hoisted out of `start` so `cancel()` can reach it: when the browser disconnects the
  // stream is cancelled, and without this the 2s poll kept reading the scan forever
  // (every enqueue threw into the swallowing catch, so close() was never reached).
  let closed = false;
  let poll: ReturnType<typeof setInterval> | undefined;
  let keepalive: ReturnType<typeof setInterval> | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    if (poll) clearInterval(poll);
    if (keepalive) clearInterval(keepalive);
    try { streamController?.close(); } catch { /* already closed or cancelled */ }
  };
  /** Enqueue, and stop everything if the stream has gone (enqueue throws once cancelled). */
  const send = (chunk: string): boolean => {
    if (closed || !streamController) return false;
    try {
      streamController.enqueue(encoder.encode(chunk));
      return true;
    } catch {
      close();
      return false;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      close();
    },
    async start(controller) {
      streamController = controller;

      keepalive = setInterval(() => {
        send(": ping\n\n");
      }, 15_000);

      async function tick() {
        if (closed) return;
        try {
          const scan = await prisma.pulseScan.findFirst({
            where: { id: scanId, workspaceId },
            select: { ...SCALAR_SELECT, checks: { orderBy: { sortOrder: "asc" }, select: CHECK_SELECT } },
          });
          if (!scan) { close(); return; }

          const fresh = scan.checks.filter((c) => !sent.has(c.checkKey));
          if (fresh.length > 0) {
            for (const c of fresh) sent.add(c.checkKey);
            const ok = send(
              sseEvent("checks", {
                checks: fresh.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
              }),
            );
            if (!ok) return;
          }

          if (!send(sseEvent("meta", { scan: { ...scalars(scan), ...(unreadFromChecks(scan.checks) ? { healthScore: null } : {}) }, totalChecks: scan.checks.length }))) return;

          if (scan.status !== "RUNNING") {
            send(sseEvent("complete", {}));
            close();
          }
        } catch {
          // Swallow transient DB errors — the next tick (or client reconnect) recovers.
        }
      }

      // Emit immediately, then poll.
      await tick();
      if (!closed) poll = setInterval(tick, 2_000);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
