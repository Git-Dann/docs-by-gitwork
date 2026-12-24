"use client";

/**
 * Who each of the team is in the client's tool (CLAUDE.md §484). A row for each of ours, not each
 * of theirs: a client can have hundreds of people, and only the ones who are us matter.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { useToast } from "@/components/ui/toast";
import { IntegrationDialog } from "@/components/integrations/integration-dialog";
import { useIntegrationPeople, useSetIntegrationPeople } from "@/hooks/use-integrations";
import type { PeopleResponse } from "@/lib/integrations/people";

function People({ slug, id, found, onClose, onSaved }: { slug: string; id: string; found: PeopleResponse; onClose: () => void; onSaved: () => void }) {
  const save = useSetIntegrationPeople(slug);
  const { success, error } = useToast();
  // The ones already matched first. Sorted once, so a row doesn't jump as it's changed.
  const [rows, setRows] = useState(() => [...found.team].sort((a, b) => Number(Boolean(b.id)) - Number(Boolean(a.id)) || a.name.localeCompare(b.name)));

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // The Edit client dialog underneath is a form too, and React would pass this on to it.
        e.stopPropagation();
        save.mutate(
          { id, people: rows.map((r) => ({ userId: r.userId, id: r.id })) },
          {
            onSuccess: () => {
              success("Saved", "Reading everything again to see who's on what.");
              onClose();
              onSaved();
            },
            onError: (err) => error("Couldn't save that", err instanceof Error ? err.message : undefined),
          },
        );
      }}
    >
      <ul className="min-h-0 flex-1 divide-y divide-[var(--border-1)] overflow-y-auto border-t border-[var(--border-1)]">
        {rows.map((r) => (
          <li key={r.userId} className="flex items-center gap-3 px-5 py-2.5" data-person-row>
            <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--text-1)]" title={r.name}>
              {r.name}
            </span>
            <select
              className="app-select !w-[240px] max-w-[60%] shrink-0"
              aria-label={`Who ${r.name} is there`}
              value={r.id ?? ""}
              onChange={(e) => {
                const to = e.target.value || null;
                setRows((all) => all.map((x) => (x.userId === r.userId ? { ...x, id: to } : x)));
              }}
            >
              <option value="">Not matched</option>
              {found.people.map((p) => (
                <option key={p.id} value={p.id} disabled={rows.some((x) => x.userId !== r.userId && x.id === p.id)}>
                  {p.name}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      <div className="flex shrink-0 justify-end border-t border-[var(--border-1)] px-5 py-3">
        <Button type="submit" variant="primary" size="sm" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function IntegrationPeopleDialog({ slug, id, tool, sends, onClose, onSaved }: { slug: string; id: string; tool: string; sends: boolean; onClose: () => void; onSaved: () => void }) {
  const q = useIntegrationPeople(slug, id);
  return (
    <IntegrationDialog title="MATCH PEOPLE" onClose={onClose} panelClassName="app-dialog-fixed w-full max-w-[560px]">
      <p className="px-5 py-4 text-[14px] leading-relaxed text-[var(--text-2)]">
        Choose who each of the team is in {tool}. When work there is given to one of them, the card here follows{sends ? ", and the other way round" : ""}. Nobody else in {tool} is ever changed.
      </p>
      {q.data ? (
        <People slug={slug} id={id} found={q.data} onClose={onClose} onSaved={onSaved} />
      ) : q.isError ? (
        <p className="border-t border-[var(--border-1)] px-5 py-4 text-[14px] text-[var(--text-3)]">
          {q.error instanceof Error ? q.error.message : "Couldn't read the people just now."}{" "}
          <button type="button" onClick={() => void q.refetch()} className="app-button app-button-hyperlink">
            Try again
          </button>
        </p>
      ) : (
        <div className="space-y-2 border-t border-[var(--border-1)] px-5 py-4" aria-label="Reading the people">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      )}
    </IntegrationDialog>
  );
}
