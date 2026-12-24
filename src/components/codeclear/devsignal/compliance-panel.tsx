"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { WidgetCard } from "@/components/codeclear/codeclear-shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { useToast } from "@/components/ui/toast";
import { Modal } from "@/components/ui/modal";
import { useEraseDevSignalData, useUpdateDevSignalDataRequest } from "@/hooks/use-devsignal";
import { usePermissions } from "@/hooks/use-permissions";
import { DATA_REQUEST_LABELS } from "@/lib/devsignal/processing-notice";
import type { DevSignalAssessmentDTO, DevSignalDataRequestDTO } from "@/types/devsignal";

const REQUEST_TONE: Record<string, string> = {
  OPEN: "border-amber-200 bg-amber-50 text-amber-700",
  ACKNOWLEDGED: "border-sky-200 bg-sky-50 text-sky-700",
  RESOLVED: "border-emerald-200 bg-emerald-50 text-emerald-700",
};

/**
 * Compliance surface for the reviewer: whether the candidate gave consent (and
 * to which notice version), plus their data-rights requests (explanation /
 * appeal / erasure) with actions. An erasure happens when an Admin says so here,
 * never because the form was sent.
 */
export function CompliancePanel({ id, a }: { id: string; a: DevSignalAssessmentDTO }) {
  const consent = a.consent ?? null;
  const requests = a.dataRequests ?? [];

  return (
    <WidgetCard number="06" name="Compliance">
      <div>
        <p className="widget-data-label mb-1.5">Consent</p>
        {consent ? (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Consented
            </span>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-4)]">
              {new Date(consent.agreedAt).toLocaleDateString("en-GB")} · notice {consent.noticeVersion} · processing ✓ ·
              human-review ✓{consent.transcriptRetention ? " · transcript ✓" : ""}
            </p>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Awaiting consent
          </span>
        )}
      </div>

      <div className="mt-4">
        <p className="mb-1.5 flex items-center gap-2 widget-data-label">
          Data requests
          {requests.length > 0 && (
            <span className="rounded-full bg-[var(--surface-2)] px-1.5 font-mono text-[10px] font-semibold text-[var(--text-3)]">
              {requests.length}
            </span>
          )}
        </p>
        {requests.length === 0 ? (
          <p className="text-xs text-[var(--text-4)]">None.</p>
        ) : (
          <div className="space-y-2.5">
            {requests.map((r) => (
              <RequestRow key={r.id} assessmentId={id} name={a.candidateName} r={r} />
            ))}
          </div>
        )}
      </div>
    </WidgetCard>
  );
}

function RequestRow({ assessmentId, name, r }: { assessmentId: string; name: string; r: DevSignalDataRequestDTO }) {
  const toast = useToast();
  const router = useRouter();
  const { isAdminOrAbove } = usePermissions();
  const erase = useEraseDevSignalData();
  const [confirming, setConfirming] = useState(false);
  const erasure = r.type === "ERASURE";
  const update = useUpdateDevSignalDataRequest(assessmentId);

  const setStatus = async (status: "ACKNOWLEDGED" | "RESOLVED") => {
    try {
      await update.mutateAsync({ id: r.id, status });
      toast.success(status === "RESOLVED" ? "Marked resolved" : "Acknowledged");
    } catch (e) {
      toast.error("Could not update", e instanceof Error ? e.message : undefined);
    }
  };

  const eraseNow = async () => {
    try {
      const { erased } = await erase.mutateAsync(r.id);
      toast.success(
        "Their data is deleted",
        erased.recordDeleted ? undefined : "They're in Staff or Developers, so that record is still there.",
      );
      // This page was about the assessment that has just gone.
      router.push("/app/staff/hiring/devsignal");
    } catch (e) {
      toast.error("Nothing was deleted", e instanceof Error ? e.message : undefined);
    }
  };

  return (
    <div className="rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-2)]">{DATA_REQUEST_LABELS[r.type]}</span>
        <span
          className={cn(
            "rounded-[4px] border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em]",
            REQUEST_TONE[r.status] ?? "",
          )}
        >
          {r.status}
        </span>
      </div>
      {r.message && <p className="mt-1 text-xs leading-relaxed text-[var(--text-3)]">{r.message}</p>}
      <p className="mt-1 font-mono text-[10px] text-[var(--text-4)]">{new Date(r.createdAt).toLocaleString("en-GB")}</p>
      {r.status !== "RESOLVED" && (
        <div className="mt-2 flex flex-wrap gap-2">
          {r.status === "OPEN" && (
            <Button variant="secondary" size="xs" onClick={() => setStatus("ACKNOWLEDGED")} disabled={update.isPending}>
              Acknowledge
            </Button>
          )}
          <Button variant="secondary" size="xs" onClick={() => setStatus("RESOLVED")} disabled={update.isPending}>
            {erasure ? "Close without deleting" : "Mark resolved"}
          </Button>
          {erasure && isAdminOrAbove && (
            <button type="button" className="app-button app-button-danger app-button-xs" onClick={() => setConfirming(true)}>
              Delete their data…
            </button>
          )}
        </div>
      )}
      <Modal open={confirming} onClose={() => setConfirming(false)} title="DELETE THEIR DATA" panelClassName="w-full max-w-md">
        <div className="space-y-3 p-5 text-[14px] leading-6 text-[var(--text-2)]">
          <p>
            This deletes every assessment {name} has done here: their answers, code, scores, decisions and this request. If they
            were only ever a candidate, their record goes too. If they&apos;re in Staff or Developers, that record stays.
          </p>
          <p>
            It can&apos;t be undone. Their email address goes with it, so if you want to tell them it&apos;s done, take it from the
            email you were sent about this request first.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={erase.isPending}>
              Cancel
            </Button>
            <button type="button" className="app-button app-button-danger app-button-sm" onClick={() => void eraseNow()} disabled={erase.isPending}>
              {erase.isPending ? "Deleting…" : "Delete their data"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
