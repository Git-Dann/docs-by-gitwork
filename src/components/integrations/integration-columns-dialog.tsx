"use client";

/**
 * Which of the client's own columns each of our fields comes from, and goes back to (CLAUDE.md
 * §481). Left on Automatic a column is found by its name, and the row says which one that is.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { useToast } from "@/components/ui/toast";
import { IntegrationDialog } from "@/components/integrations/integration-dialog";
import { useIntegrationColumns, useSetIntegrationColumns } from "@/hooks/use-integrations";
import { COLUMN_FIELDS, fits, type Choices, type ColumnField, type ColumnsResponse } from "@/lib/integrations/columns";
import { columnByName } from "@/lib/integrations/feed-map";

/** A column's name can be anything, so ours can't be mistaken for one. */
const AUTO = "auto";
const NONE = "none";
const pick = (name: string) => `column:${name}`;

function Fields({ slug, id, found, onClose, onSaved }: { slug: string; id: string; found: ColumnsResponse; onClose: () => void; onSaved: () => void }) {
  const save = useSetIntegrationColumns(slug);
  const { success, error } = useToast();
  const [choices, setChoices] = useState<Choices>(found.choices);

  const choose = (field: ColumnField, value: string) =>
    setChoices(({ [field]: _was, ...rest }) => (value === AUTO ? rest : { ...rest, [field]: value === NONE ? null : value.slice(pick("").length) }));

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // The Edit client dialog underneath is a form too, and React would pass this on to it.
        e.stopPropagation();
        save.mutate(
          { id, columns: choices },
          {
            onSuccess: () => {
              success("Saved", "Reading everything again with those columns.");
              onClose();
              onSaved();
            },
            onError: (err) => error("Couldn't save that", err instanceof Error ? err.message : undefined),
          },
        );
      }}
    >
      <ul className="min-h-0 flex-1 divide-y divide-[var(--border-1)] overflow-y-auto border-t border-[var(--border-1)]">
        {COLUMN_FIELDS.map(({ field, label }) => {
          const chosen = choices[field];
          const auto = columnByName(field, found, choices);
          const taken = (name: string) => COLUMN_FIELDS.some((f) => f.field !== field && choices[f.field] === name);
          return (
            <li key={field} className="flex items-center gap-3 px-5 py-2.5" data-column-row>
              <span className="min-w-0 flex-1 text-[14px] text-[var(--text-1)]">{label}</span>
              <select className="app-select !w-[240px] max-w-[60%] shrink-0" aria-label={`Column for ${label}`} value={chosen === undefined ? AUTO : chosen === null ? NONE : pick(chosen)} onChange={(e) => choose(field, e.target.value)}>
                <option value={AUTO}>{auto ? `Automatic: ${auto}` : "Automatic: none"}</option>
                <option value={NONE}>Don&apos;t read it</option>
                {found.columns
                  .filter((c) => fits(field, c.kind) || c.name === chosen)
                  .map((c) => (
                    <option key={c.name} value={pick(c.name)} disabled={taken(c.name)}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </li>
          );
        })}
      </ul>
      <div className="flex shrink-0 justify-end border-t border-[var(--border-1)] px-5 py-3">
        <Button type="submit" variant="primary" size="sm" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function IntegrationColumnsDialog({ slug, id, tool, sends, onClose, onSaved }: { slug: string; id: string; tool: string; sends: boolean; onClose: () => void; onSaved: () => void }) {
  const q = useIntegrationColumns(slug, id);
  return (
    <IntegrationDialog title="MATCH COLUMNS" onClose={onClose} panelClassName="app-dialog-fixed w-full max-w-[560px]">
      <p className="px-5 py-4 text-[14px] leading-relaxed text-[var(--text-2)]">
        Choose the {tool} column each field is read from{sends ? ", and changed in" : ""}. The title is always the item&apos;s own name.
      </p>
      {q.data ? (
        <Fields slug={slug} id={id} found={q.data} onClose={onClose} onSaved={onSaved} />
      ) : q.isError ? (
        <p className="border-t border-[var(--border-1)] px-5 py-4 text-[14px] text-[var(--text-3)]">
          {q.error instanceof Error ? q.error.message : "Couldn't read the columns just now."}{" "}
          <button type="button" onClick={() => void q.refetch()} className="app-button app-button-hyperlink">
            Try again
          </button>
        </p>
      ) : (
        <div className="space-y-2 border-t border-[var(--border-1)] px-5 py-4" aria-label="Reading the columns">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      )}
    </IntegrationDialog>
  );
}
