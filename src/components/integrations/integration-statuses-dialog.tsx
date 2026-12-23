"use client";

/**
 * Where a tool's own statuses go on the board (CLAUDE.md §448): one row a name, with the guess
 * filled in. The ones whose name says nothing come first.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { IntegrationDialog } from "@/components/integrations/integration-dialog";
import { useIntegrationStatuses } from "@/hooks/use-integrations";
import type { FoundryTaskStatus } from "@/lib/integrations/item";
import { STATUS_CHOICES, type StatusPlace } from "@/lib/integrations/status-map";

export function IntegrationStatusesDialog({ slug, id, tool, arrives, places, onClose, onSaved }: { slug: string; id: string; tool: string; arrives: boolean; places: StatusPlace[]; onClose: () => void; onSaved: () => void }) {
  const save = useIntegrationStatuses(slug);
  const { success, error } = useToast();
  // As it was when opened: a sync finishing underneath mustn't reshuffle the rows.
  const [rows, setRows] = useState(places);
  return (
    <IntegrationDialog title="WHERE STATUSES GO" onClose={onClose} panelClassName="app-dialog-fixed w-full max-w-[560px]">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          // The Edit client dialog underneath is a form too, and React would pass this on to it.
          e.stopPropagation();
          save.mutate(
            { id, statusNames: rows.map(({ name, status }) => ({ name, status })) },
            {
              onSuccess: () => {
                success("Saved", arrives ? "It applies to whatever is sent from now on." : "Reading everything again to move the cards.");
                onClose();
                onSaved();
              },
              onError: (err) => error("Couldn't save that", err instanceof Error ? err.message : undefined),
            },
          );
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
          <p className="px-5 py-4 text-[14px] leading-relaxed text-[var(--text-2)]">Choose the column each of {tool}&apos;s statuses belongs in. A card somebody has moved here since stays where they put it.</p>
          <ul className="divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]">
            {rows.map((r, i) => (
              <li key={r.name} className="flex items-center gap-3 px-5 py-2.5" data-status-row>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-[var(--text-1)]" title={r.name}>
                    {r.name}
                  </span>
                  {r.unsure ? <span className="block text-[12px] text-[var(--warning-text)]">Not recognised</span> : null}
                </span>
                <select
                  className="app-select !w-[148px] shrink-0"
                  aria-label={`Where ${r.name} goes`}
                  value={r.status}
                  onChange={(e) => {
                    const status = e.target.value as FoundryTaskStatus;
                    setRows((all) => all.map((x, j) => (j === i ? { ...x, status, unsure: false } : x)));
                  }}
                >
                  {STATUS_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex shrink-0 justify-end border-t border-[var(--border-1)] px-5 py-3">
          <Button type="submit" variant="primary" size="sm" loading={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </IntegrationDialog>
  );
}
