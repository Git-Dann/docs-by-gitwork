"use client";

/**
 * The business suite's gallery (§337): every Press template a small business runs on, grouped by
 * what it is for. Pick a client (or none), pick a template, and Foundry writes the .docx in the
 * business's own branding with both parties' details filled in, then opens it in Press.
 *
 * Admins and Super Admins only: the library shows the door only to them, and the server refuses
 * anyone else.
 */

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { useClientList } from "@/hooks/use-proposals";
import { createProposal } from "@/lib/api";
import { cn } from "@/lib/format";
import { SUITE_GROUPS, SUITE_TEMPLATES, type SuiteGroup, type SuiteTemplate } from "@/lib/press-suite";

type Filter = "All" | SuiteGroup;

export function BusinessSuiteGallery({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const clientsQuery = useClientList({ status: "ALL", search: "" }, { enabled: open });
  const clients = useMemo(
    () => [...(clientsQuery.data?.clients ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [clientsQuery.data?.clients],
  );
  const [clientId, setClientId] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = SUITE_GROUPS.filter((g) => filter === "All" || g.id === filter);

  async function create(template: SuiteTemplate) {
    if (busy) return;
    setBusy(template.id);
    setError(null);
    try {
      const { proposal } = await createProposal({
        documentType: "PRESS",
        pressSuite: template.id,
        clientId: template.forClient && clientId ? clientId : undefined,
      });
      router.push(`/app/docs/press/${proposal.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not create the ${template.name.toLowerCase()}.`);
      setBusy(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Business suite" panelClassName="max-w-5xl">
      <div className="flex max-h-[78vh] flex-col">
        <div className="flex shrink-0 flex-col gap-3 border-b border-[var(--border-2)] px-5 pb-4 pt-1 sm:flex-row sm:items-end sm:justify-between">
          <p className="max-w-xl text-[13px] leading-relaxed text-[var(--text-3)]">
            Word documents in your own branding, written for you. Choose a client and their name, address and VAT
            number are filled in; anything Foundry does not know is left as a{" "}
            <span className="font-mono text-[12px] text-[var(--text-2)]">[placeholder]</span> to replace.
          </p>
          <label className="flex shrink-0 flex-col gap-1 text-[12px] font-semibold text-[var(--text-2)]">
            For client
            <select
              className="app-input h-9 min-w-[14rem] text-[16px] sm:text-[13px]"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">No client yet</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div role="tablist" aria-label="Filter templates" className="flex shrink-0 gap-1 overflow-x-auto px-5 pb-1 pt-3">
          {(["All", ...SUITE_GROUPS.map((g) => g.id)] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "shrink-0 rounded-[6px] px-2.5 py-1.5 text-[12.5px] font-semibold transition",
                filter === f
                  ? "bg-[var(--surface-brand-soft)] text-[var(--brand-700)]"
                  : "text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
              )}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-2">
          {groups.map((group) => (
            <section key={group.id} className="mt-3">
              <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
                {group.id} <span className="font-normal normal-case tracking-normal">· {group.blurb}</span>
              </h3>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {SUITE_TEMPLATES.filter((t) => t.group === group.id).map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => void create(t)}
                      disabled={busy !== null}
                      className="group flex h-full w-full flex-col rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-3 text-left transition hover:border-[var(--brand-600)] disabled:opacity-60"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-semibold text-[var(--text-1)]">{t.name}</span>
                        <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
                          {t.cover === "none" ? "Letterhead" : "Cover"}
                        </span>
                      </span>
                      <span className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-3)]">{t.description}</span>
                      <span className="mt-auto pt-2 text-[12px] font-semibold text-[var(--brand-700)]">
                        {busy === t.id ? "Writing…" : t.forClient && !clientId ? "Create, client to fill in" : "Create"}
                        <span aria-hidden> &rarr;</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {error ? <p className="mt-3 text-[12.5px] text-[var(--danger-500)]">{error}</p> : null}
        </div>
      </div>
    </Modal>
  );
}
