"use client";

/**
 * The Overview tab's canvas — the document's own metadata, not its content.
 *
 * Split out of `proposal-editor-layout.tsx`, which had grown to 2,989 lines with 31 `useState`
 * hooks and was the file a new developer bounced off. This part is genuinely separable: it takes
 * the proposal and a change handler and shares no state with the builder, so it was length
 * rather than coupling that kept it there.
 */

import { useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { cn, statusLabel } from "@/lib/format";
import {
  documentReadiness,
  readinessSummary,
  type ReadinessFinding,
} from "@/lib/sections/document-readiness";
import type { ProposalDocument, ProposalSection } from "@/types/proposal";

export function OverviewCanvas({
  proposal,
  sections,
  onProposalChange,
}: {
  proposal: ProposalDocument;
  sections: ProposalSection[];
  onProposalChange: (next: ProposalDocument) => void;
}) {
  const set = (patch: Partial<ProposalDocument>) => onProposalChange({ ...proposal, ...patch });

  const findings = documentReadiness({
    clientName: proposal.clientName,
    expiresAt: proposal.expiresAt,
    metadata: proposal.metadata,
    sections,
  });
  const { blockers, warnings, ready } = readinessSummary(findings);

  return (
    <div className="space-y-5">
      {/* 02 // READINESS — the question this page should answer: is it ready to send, and if
          not, what is missing? Every row is actionable and names the block it lives in. This
          replaced a card that counted sections, which the outline already shows. */}
      <section className="widget-card overflow-hidden">
        <div className="widget-header">
          <span className="widget-header-label">02 {"// "}READINESS</span>
          <span className={cn("widget-header-right", ready ? "text-[var(--success-text)]" : undefined)}>
            {ready ? "READY TO SEND" : `${blockers} BLOCKER${blockers === 1 ? "" : "S"} · ${warnings} TO CHECK`}
          </span>
        </div>

        {findings.length === 0 ? (
          <p className="p-4 text-sm text-[var(--text-3)]">
            Nothing outstanding — no unfilled placeholders, no empty blocks, client and author
            named, expiry set.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-3)]">
            {findings.map((finding: ReadinessFinding) => (
              <li key={finding.id} className="flex items-start gap-3 px-4 py-2.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                    finding.severity === "blocker"
                      ? "bg-[var(--danger-500)]"
                      : "bg-[var(--warning-500)]",
                  )}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-[var(--text-1)]">
                    {finding.label}
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--text-3)]">{finding.detail}</span>
                </span>
                <span className="ml-auto shrink-0 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]">
                  {finding.severity === "blocker" ? "Blocker" : "Check"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="widget-card overflow-hidden">
        <div className="widget-header">
          <span className="widget-header-label">03 {"// "}DOCUMENT</span>
          <span className="widget-header-right">SETTINGS</span>
        </div>

        <div className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label="Title" hint="Shown on the cover and in the Docs list.">
            <input
              className="app-input"
              value={proposal.title}
              onChange={(event) => set({ title: event.target.value })}
            />
          </Field>

          <Field
            label="Client"
            hint={
              proposal.clientId
                ? "Linked to a Portal client."
                : "No Portal record linked — this is a prospect."
            }
          >
            <input
              className="app-input"
              value={proposal.clientName ?? ""}
              placeholder="Client name"
              onChange={(event) => set({ clientName: event.target.value || null })}
            />
          </Field>

          <Field label="Product / project" hint="Optional. Sits under the title on the cover.">
            <input
              className="app-input"
              value={proposal.productName ?? ""}
              onChange={(event) => set({ productName: event.target.value || null })}
            />
          </Field>

          <Field
            label="Prepared by"
            hint="The author named on the cover. Older documents still say “Foundry Owner”."
          >
            <input
              className="app-input"
              value={proposal.metadata.owner ?? ""}
              placeholder="Name"
              onChange={(event) =>
                set({ metadata: { ...proposal.metadata, owner: event.target.value } })
              }
            />
          </Field>

          <Field label="Version" hint="Free text — e.g. v1.0, Rev B.">
            <input
              className="app-input"
              value={proposal.version ?? ""}
              onChange={(event) => set({ version: event.target.value })}
            />
          </Field>

          <Field label="Status">
            <select
              className="app-select app-select-chevron pr-9"
              value={proposal.status}
              onChange={(event) => set({ status: event.target.value as ProposalDocument["status"] })}
            >
              {DOC_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Expires" hint="Leave empty for no expiry.">
            <DatePicker
              value={proposal.expiresAt ? proposal.expiresAt.slice(0, 10) : ""}
              onChange={(next) => set({ expiresAt: next ? new Date(next).toISOString() : null })}
            />
          </Field>

          <Field label="Labels" hint="Internal only — never shown to the client.">
            <LabelEditor labels={proposal.labels ?? []} onChange={(labels) => set({ labels })} />
          </Field>

          <div className="sm:col-span-2">
            <Field label="Summary" hint="Used in the Docs list and by AI when drafting.">
              <textarea
                className="app-input min-h-[76px] resize-y px-3 py-2"
                value={proposal.summary ?? ""}
                onChange={(event) => set({ summary: event.target.value })}
              />
            </Field>
          </div>
        </div>

        {/* Read-only facts, grouped and LABELLED read-only. `documentNumber` in particular is not
            on `proposalUpdateSchema`, so rendering it as an input would silently discard every
            keystroke — the exact defect the old theme toggle shipped with. */}
        <div className="border-t border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-3">
          <p className="app-eyebrow mb-2">Read-only</p>
          <dl className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-3">
            <ReadOnly label="Number" value={proposal.documentNumber ?? "—"} />
            <ReadOnly label="Type" value={proposal.documentType} />
            <ReadOnly label="Blocks" value={String(sections.length)} />
          </dl>
        </div>
      </section>
    </div>
  );
}

/** One labelled control. Label above, control full width — never crammed side by side. */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0">
      <span className="app-eyebrow">{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {hint ? <span className="mt-1 block text-[11px] text-[var(--text-4)]">{hint}</span> : null}
    </label>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 sm:block">
      <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]">
        {label}
      </dt>
      <dd className="font-mono text-xs text-[var(--text-2)]">{value}</dd>
    </div>
  );
}

const DOC_STATUSES = [
  "DRAFT",
  "PRODUCT_SIGN_OFF",
  "TECH_SIGN_OFF",
  "IN_REVIEW",
  "APPROVED",
  "SENT",
  "ACCEPTED",
  "DECLINED",
  "ARCHIVED",
] as const;





/**
 * Compact label editor — chips for each existing label + an inline input that adds a new label
 * on Enter. Lives in the editor header so the operator can tag a document without leaving the
 * canvas. Labels are persisted via the same draft → autosave pipeline as everything else.
 */
export function LabelEditor({
  labels,
  onChange,
}: {
  labels: string[];
  onChange: (next: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  function commit() {
    const value = draft.trim();
    if (!value) {
      setAdding(false);
      setDraft("");
      return;
    }
    if (labels.includes(value)) {
      setDraft("");
      return;
    }
    onChange([...labels, value]);
    setDraft("");
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {labels.map((label) => (
        <span
          key={label}
          className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--brand-200)] px-2 py-0.5 text-[11px] font-medium text-[var(--brand-700)]"
        >
          {label}
          <button
            type="button"
            onClick={() => onChange(labels.filter((entry) => entry !== label))}
            className="text-[var(--brand-700)] hover:text-[var(--brand-800)]"
            aria-label={`Remove ${label} label`}
          >
            ×
          </button>
        </span>
      ))}
      {adding ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              setAdding(false);
              setDraft("");
            }
          }}
          maxLength={40}
          placeholder="New label"
          className="h-6 w-32 rounded-[4px] border border-[var(--border-2)] bg-white px-2 text-[11px] focus:border-[var(--brand-500)] focus:outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center rounded-[4px] border border-dashed border-[var(--border-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-4)] hover:border-[var(--brand-500)] hover:text-[var(--brand-700)]"
        >
          + label
        </button>
      )}
    </div>
  );
}
